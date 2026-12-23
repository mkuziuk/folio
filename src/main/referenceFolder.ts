import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, opendir, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import type { ReferenceFolder } from '../shared/model'

const maxEntries = 3000
const maxResults = 20
const maxDepth = 8
const unavailable = 'This file is unavailable or has changed. Reconnect the folder to try again.'
// A 64-bit file ID can lose its low bits as a JavaScript number. Keep the
// exact value through the open-handle check and serialize large IDs as text.
const exact = { bigint: true } as const
type Identity = { dev: bigint; ino: bigint }
type Entry = Identity & { id: string; name: string; size: bigint; mtimeNs: bigint; ctimeNs: bigint }
export type SavedFolder = {
  kind: 'folder'
  root: string
  dev: number | string
  ino: number | string
}
const savedId = (id: bigint) => (Number.isSafeInteger(Number(id)) ? Number(id) : String(id))
const same = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino
const folded = (s: string) => s.normalize('NFKC').toLowerCase().replaceAll('ё', 'е')
const allowedName = (s: string) =>
  !s.startsWith('.') &&
  !/[\\:\p{Cc}\p{Cf}]/u.test(s) &&
  !/^(?:node_modules|__MACOSX|\$RECYCLE\.BIN|System Volume Information)$/i.test(s) &&
  !/\.(?:asar|app|bundle|photoslibrary)$/i.test(s)
const maxSize = (name: string) =>
  /\.pdf$/i.test(name)
    ? 32 * 1024 * 1024
    : /\.(?:md|markdown|txt)$/i.test(name)
      ? 2 * 1024 * 1024
      : 0

/** Only a native picker supplies the root. Model calls use opaque IDs, never paths.
 * Keep names local until a search matches. No file contents are indexed. */
export class FolderGrant {
  readonly info: ReferenceFolder
  private revoked = false
  private catalog?: Promise<{ files: Entry[]; truncated: boolean }>
  private constructor(
    private root: string,
    private identity: Identity,
    readonly bookId: string,
    chatId: string,
  ) {
    this.info = { id: randomUUID(), name: basename(root), chatId }
  }

  static async create(path: string, bookId: string, chatId: string) {
    try {
      if (!isAbsolute(path) || !bookId || !chatId || path.split(sep).includes('..'))
        throw new Error()
      const chosen = await lstat(path, exact)
      if (!chosen.isDirectory()) throw new Error()
      // The OS may return an alias such as /var on macOS. Pin the resolved
      // directory, and reject a selected link, a whole drive or a home tree.
      const root = await realpath(path)
      const home = await realpath(homedir())
      const toHome = relative(root, home)
      if (
        !basename(root) ||
        !allowedName(basename(root)) ||
        root.split(sep).some((part) => /\.asar$/i.test(part)) ||
        !(isAbsolute(toHome) || toHome === '..' || toHome.startsWith('..' + sep)) ||
        !same(chosen, await lstat(root, exact))
      )
        throw new Error()
      return new FolderGrant(root, chosen, bookId, chatId)
    } catch {
      throw new Error(
        'Choose a specific, readable folder, such as a course folder. Links, home folders and whole drives are unavailable.',
      )
    }
  }

  savedChoice(): SavedFolder {
    return {
      kind: 'folder',
      root: this.root,
      dev: savedId(this.identity.dev),
      ino: savedId(this.identity.ino),
    }
  }

  static async restore(saved: SavedFolder, bookId: string, chatId: string) {
    const folder = await FolderGrant.create(saved.root, bookId, chatId)
    const { root, dev, ino } = folder.savedChoice()
    if (root !== saved.root || dev !== saved.dev || ino !== saved.ino) throw new Error(unavailable)
    return folder
  }

  matches(bookId: string, folder?: Pick<ReferenceFolder, 'id' | 'chatId'>) {
    return (
      !this.revoked &&
      this.bookId === bookId &&
      this.info.id === folder?.id &&
      this.info.chatId === folder.chatId
    )
  }

  revoke() {
    this.revoked = true
    this.catalog = undefined
  }

  private async checkRoot() {
    if (
      !same(this.identity, await lstat(this.root, exact)) ||
      relative(this.root, await realpath(this.root)) !== '' ||
      this.revoked
    )
      throw new Error()
  }

  private async list() {
    const files: Entry[] = []
    const dirs = [{ path: this.root, depth: 0 }]
    let remaining = maxEntries
    for (const dir of dirs) {
      if (this.revoked) throw new Error()
      try {
        if (relative(dir.path, await realpath(dir.path)) !== '') continue
        for await (const entry of await opendir(dir.path)) {
          if (this.revoked || --remaining < 0) return { files, truncated: true }
          if (!allowedName(entry.name)) continue
          const path = join(dir.path, entry.name)
          const name = relative(this.root, path).split(sep).join('/')
          if (name.length > 512) continue
          if (entry.isDirectory() && dir.depth < maxDepth) {
            dirs.push({ path, depth: dir.depth + 1 })
            continue
          }
          const limit = maxSize(name)
          if (!entry.isFile() || !limit) continue
          const stat = await lstat(path, exact).catch(() => undefined)
          if (!stat?.isFile() || stat.nlink !== 1n || !stat.size || stat.size > limit) continue
          const { size, dev, ino, mtimeNs, ctimeNs } = stat
          files.push({ id: randomUUID(), name, size, dev, ino, mtimeNs, ctimeNs })
        }
      } catch {
        if (dir.depth === 0) throw new Error()
        // Ignore inaccessible subfolders without exposing their paths.
      }
    }
    return { files, truncated: false }
  }

  async find(query: string, offset = 0) {
    try {
      if (this.revoked || isAbsolute(query) || query.split(/[\\/]/).includes('..'))
        throw new Error()
      await this.checkRoot()
      const { files, truncated } = await (this.catalog ??= this.list())
      await this.checkRoot()
      const terms = folded(query)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .slice(0, 12)
      const matches = files
        .map(({ id, name }) => {
          const path = folded(name)
          return { id, name, score: terms.filter((part) => path.includes(part)).length }
        })
        .filter((f) => !query.trim() || f.score)
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      return {
        files: matches.slice(offset, offset + maxResults).map(({ id, name }) => ({ id, name })),
        nextOffset: offset + maxResults < matches.length ? offset + maxResults : undefined,
        truncated,
      }
    } catch {
      throw new Error(unavailable)
    }
  }

  async read(id: string) {
    try {
      const file = (await this.catalog)?.files.find((item) => item.id === id)
      if (!file) throw new Error()
      await this.checkRoot()
      const path = join(this.root, file.name)
      // Reject changed path components, including a symlink to another
      // directory. Check the actual open handle before reading a single byte.
      if (relative(path, await realpath(path)) !== '' || !(await lstat(path)).isFile())
        throw new Error()
      const handle = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      try {
        const check = async () => {
          const stat = await handle.stat(exact)
          if (
            !stat.isFile() ||
            !same(stat, file) ||
            stat.nlink !== 1n ||
            stat.size !== file.size ||
            stat.mtimeNs !== file.mtimeNs ||
            stat.ctimeNs !== file.ctimeNs ||
            relative(path, await realpath(path)) !== ''
          )
            throw new Error()
          await this.checkRoot()
        }
        await check()
        const bytes = new Uint8Array(Number(file.size))
        let offset = 0
        while (offset < bytes.length) {
          const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset)
          if (!bytesRead || this.revoked) throw new Error()
          offset += bytesRead
        }
        await check()
        return { name: file.name, bytes }
      } finally {
        await handle.close()
      }
    } catch {
      throw new Error(unavailable)
    }
  }
}
