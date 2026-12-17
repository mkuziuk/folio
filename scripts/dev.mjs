import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { once } from 'node:events'
import electron from 'electron'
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
    if (exit !== 0 || quitting) return
    if (child) {
      const previous = child
      child = null
      previous.kill()
      await once(previous, 'exit')
    }
    const current = (child = spawn(electron, ['.'], { stdio: 'inherit' }))
    current.once('exit', () => {
      if (child === current) process.exit()
    })
  } finally {
    busy = false
    if (again) {
      again = false
      void start()
    }
  }
}
watch('src', { recursive: true }, () => {
  clearTimeout(timer)
  timer = setTimeout(start, 350)
})
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => {
    quitting = true
    child?.kill()
    process.exit()
  })
await start()
