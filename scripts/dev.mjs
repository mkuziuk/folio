import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { once } from 'node:events'
import electron from 'electron'

const singleRun = process.argv[2] === '--once'
const appArgs = process.argv.slice(singleRun ? 3 : 2)
// Editor terminals can inherit this from their host. Only the reader process
// needs it removed, so leave the build tools and the user's shell alone.
const appEnv = { ...process.env }
delete appEnv.ELECTRON_RUN_AS_NODE

let child,
  timer,
  busy = false,
  again = false,
  quitting = false
async function start() {
  if (busy) {
    again = true
    return
  }
  busy = true
  try {
    const build = spawn(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' })
    const [exit] = await once(build, 'exit')
    if (exit !== 0 || quitting) {
      if (singleRun) process.exitCode = exit ?? 1
      return
    }
    if (child) {
      const previous = child
      child = null
      previous.kill()
      await once(previous, 'exit')
    }
    const current = (child = spawn(electron, ['.', ...appArgs], { stdio: 'inherit', env: appEnv }))
    current.once('exit', (code) => {
      if (child === current) process.exit(code ?? 1)
    })
  } finally {
    busy = false
    if (again) {
      again = false
      void start()
    }
  }
}
if (!singleRun) {
  watch('src', { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(start, 350)
  })
}
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    quitting = true
    child?.kill()
    process.exit()
  })
await start()
