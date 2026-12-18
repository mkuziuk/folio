import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
async function mime(query: 'filetype' | 'default', value: string) {
  const result = await execute('/usr/bin/xdg-mime', ['query', query, value], {
    timeout: 5000,
    maxBuffer: 4096,
  })
  return result.stdout.trim()
}

// With no associated application xdg-open can send a DEB to the browser
// and still report success. Offer the verified file for APT in that case.
export async function hasDebInstaller(file: string, query = mime) {
  try {
    const type = await query('filetype', file)
    if (!/^application\/(vnd\.debian\.binary-package|x-deb|x-debian-package)$/.test(type))
      return false
    return (await query('default', type)).endsWith('.desktop')
  } catch {
    return false
  }
}
