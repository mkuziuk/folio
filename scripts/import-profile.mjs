// One-time source-install bridge. Keep predecessor paths out of the shipped
// reader. Never modify the source or merge two existing libraries.
import {
  constants,
  cpSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

// On Windows, Electron also needs the DPAPI-protected profile key. Keep it
// encrypted and leave unrelated Chromium state behind.
function copySyncState(from, temp) {
  if (process.platform !== 'win32') return
  const profile = stat(join(temp, 'Library Sync'))
  if (!profile?.isFile() || !profile.size) return
  const file = join(from, 'Local State')
  if (!stat(file)?.isFile()) return
  let key
  try {
    key = JSON.parse(readFileSync(file, 'utf8'))?.os_crypt?.encrypted_key
  } catch {
    throw Error('Could not read the Windows settings for Library Sync.')
  }
  if (typeof key === 'string' && key) {
    writeFileSync(join(temp, 'Local State'), JSON.stringify({ os_crypt: { encrypted_key: key } }), {
      flag: 'wx',
      mode: 0o600,
    })
  }
}

export async function importProfile(root) {
  const from = join(root, 'Folio Reader')
  const to = join(root, 'Rillo Reader')
  const catalog = join(from, 'Folio.sqlite3')
  if (stat(to) || !stat(from)?.isDirectory() || !stat(catalog)?.isFile()) return false
  if (stat(join(from, 'SingletonLock'))) throw Error('Quit the reader before copying its library.')
  if (!stat(join(from, 'Books'))?.isDirectory()) throw Error('Missing Books folder.')
  const temp = mkdtempSync(join(root, '.rillo-import-'))
  try {
    const db = new DatabaseSync(catalog, { readOnly: true })
    try {
      // SQLite includes any committed pages still in the write-ahead log.
      if (!db.prepare('SELECT 1 FROM library WHERE id=1').get()) throw Error('Missing library.')
      await backup(db, join(temp, 'Rillo.sqlite3'))
    } finally {
      db.close()
    }
    for (const name of ['Books', 'Library Sync', 'window.json']) {
      const file = join(from, name)
      if (!stat(file)) continue
      cpSync(file, join(temp, name), {
        recursive: true,
        mode: constants.COPYFILE_FICLONE,
        filter: (path) => {
          if (stat(path)?.isSymbolicLink()) throw Error('Unexpected link in the library.')
          return true
        },
      })
    }
    copySyncState(from, temp)
    if (stat(to) || stat(join(from, 'SingletonLock'))) throw Error('The library is in use.')
    renameSync(temp, to)
    return true
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  if (process.argv.length !== 3) throw Error('Expected the parent folder of the library.')
  await importProfile(process.argv[2])
}
