import { spawn } from 'node:child_process'
import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { OCRLine } from '../shared/model'

type Task = {
  data: string
  preview: (lines: OCRLine[]) => void
  resolve: (lines: OCRLine[]) => void
  reject: (error: Error) => void
}
type Engine = { stdin: Writable; stdout: Readable; kill(): void }

function launch(program: string, failed: () => void): Engine {
  if (program.endsWith('.cjs')) {
    const worker = new Worker(program, { stdin: true, stdout: true })
    worker.on('error', failed)
    worker.on('exit', failed)
    return {
      stdin: worker.stdin!,
      stdout: worker.stdout,
      kill: () => void worker.terminate(),
    }
  }
  const child = spawn(program, [], { stdio: ['pipe', 'pipe', 'ignore'] })
  child.on('error', failed)
  child.on('exit', failed)
  return child
}

/** Reuse the local model across nearby pages and release it after idle time. */
export class Recognition {
  private worker?: Engine
  private active?: Task
  private queue: Task[] = []
  private timer?: ReturnType<typeof setTimeout>

  constructor(private program: string) {}

  async recognize(image: string, preview: Task['preview']) {
    if (!existsSync(this.program)) throw new Error('The local text recognition engine is missing.')
    if (image.length > 32_000_000 || !/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(image))
      throw new Error('This image cannot be recognized.')
    if (this.queue.length > 8) throw new Error('Please wait for text recognition to finish.')
    return new Promise<OCRLine[]>((resolve, reject) => {
      this.queue.push({ data: image.slice(image.indexOf(',') + 1), preview, resolve, reject })
      this.run()
    })
  }
  private start() {
    const failed = () => {
      if (worker === this.worker)
        this.close(new Error('Text recognition did not complete. Please try again.'))
    }
    const worker = launch(this.program, failed)
    this.worker = worker
    worker.stdin.on('error', failed)
    createInterface({ input: worker.stdout }).on('line', (line) => {
      const task = this.active
      if (this.worker !== worker || !task) return
      try {
        const result: { lines: OCRLine[]; preview: boolean; failed: boolean } = JSON.parse(line)
        if (result.preview) {
          if (result.lines.length) task.preview(result.lines)
          return
        }
        if (result.failed) task.reject(new Error('Rillo couldn’t recognize this page.'))
        else task.resolve(result.lines)
        this.active = undefined
        this.run()
      } catch {
        failed()
      }
    })
    return worker
  }
  private run() {
    if (this.active) return
    clearTimeout(this.timer)
    const next = this.queue.shift()
    if (!next) {
      this.timer = setTimeout(() => this.close(), 180000)
      return
    }
    const worker = this.worker ?? this.start()
    this.active = next
    worker.stdin.write(next.data + '\n')
    this.timer = setTimeout(
      () => this.close(new Error('Text recognition took too long. Please try again.')),
      110000,
    )
  }
  close(error = new Error('Text recognition stopped.')) {
    clearTimeout(this.timer)
    const worker = this.worker
    this.worker = undefined
    worker?.stdin.end()
    worker?.kill()
    this.active?.reject(error)
    this.active = undefined
    for (const task of this.queue) task.reject(error)
    this.queue = []
  }
}
