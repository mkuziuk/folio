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
type Identity = { dev: number; ino: number }
type Entry = Identity & { id: string; name: string; size: number; mtimeMs: number; ctimeMs: number }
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
      const chosen = await lstat(path)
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
        !same(chosen, await lstat(root))
      )
        throw new Error()
      return new FolderGrant(root, chosen, bookId, chatId)
    } catch {
      throw new Error(
        'Choose a specific, readable folder, such as a course folder. Links, home folders and whole drives are unavailable.',
      )
    }
  }

  savedChoice() {
    return {
      kind: 'folder' as const,
      root: this.root,
      dev: this.identity.dev,
      ino: this.identity.ino,
    }
  }

  static async restore(saved: Identity & { root: string }, bookId: string, chatId: string) {
    const folder = await FolderGrant.create(saved.root, bookId, chatId)
    if (folder.root !== saved.root || !same(folder.identity, saved)) throw new Error(unavailable)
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
      !same(this.identity, await lstat(this.root)) ||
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
          const stat = await lstat(path).catch(() => undefined)
          if (!stat?.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit) continue
          const { size, dev, ino, mtimeMs, ctimeMs } = stat
          files.push({ id: randomUUID(), name, size, dev, ino, mtimeMs, ctimeMs })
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
          const stat = await handle.stat()
          if (
            !stat.isFile() ||
            !same(stat, file) ||
            stat.nlink !== 1 ||
            stat.size !== file.size ||
            stat.mtimeMs !== file.mtimeMs ||
            stat.ctimeMs !== file.ctimeMs ||
            relative(path, await realpath(path)) !== ''
          )
            throw new Error()
          await this.checkRoot()
        }
        await check()
        const bytes = new Uint8Array(file.size)
        let offset = 0
        while (offset < file.size) {
          const { bytesRead } = await handle.read(bytes, offset, file.size - offset)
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
