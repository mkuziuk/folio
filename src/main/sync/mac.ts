import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { ProtectedProfile } from './profile'

// Keep the old login-protected file intact. Even initializing its encryptor
// can ask for a password after an ad hoc signature changes.
export function macProfile(home: string, helper: string) {
  function run(action: 'seal' | 'open', input: Buffer | string) {
    return new Promise<Buffer | undefined>((resolve, reject) => {
      const child = execFile(
        helper,
        [action],
        { encoding: 'buffer', timeout: 8000, maxBuffer: 1024 * 1024 },
        (error, output) => {
          // A virtual Mac without a Secure Enclave can use a session-only
          // connection. Never fall back for an unreadable saved connection.
          if (action === 'seal' && error?.code === 69) return resolve(undefined)
          if (error || !output.length)
            return reject(new Error('Couldn’t protect sync settings on this Mac.'))
          resolve(output)
        },
      )
      // The helper may exit before reading stdin. Its exit status above
      // distinguishes that case from an unavailable Secure Enclave.
      child.stdin?.on('error', () => {}).end(input)
    })
  }
  return new ProtectedProfile(join(home, 'Library Sync.device'), {
    seal: (value) => run('seal', value),
    async open(bytes) {
      const data = await run('open', bytes)
      return { result: data!.toString() }
    },
  })
}
