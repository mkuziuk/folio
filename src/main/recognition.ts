import { type ChildProcessByStdio, spawn } from 'node:child_process'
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
type Worker = ChildProcessByStdio<Writable, Readable, null>

/** Vision can take a while to warm up on some Macs. Reuse it across nearby
 * pages, and release the model after the reader has been idle for a bit. */
export class Recognition {
  private worker?: Worker
  private active?: Task
  private queue: Task[] = []
  private timer?: ReturnType<typeof setTimeout>

  constructor(private program: string) {}

  async recognize(image: string, preview: Task['preview']) {
    if (!existsSync(this.program)) throw new Error('Text recognition requires the macOS build.')
    if (image.length > 32_000_000 || !/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(image))
      throw new Error('This image cannot be recognized.')
    if (this.queue.length > 8) throw new Error('Please wait for text recognition to finish.')
    return new Promise<OCRLine[]>((resolve, reject) => {
      this.queue.push({ data: image.slice(image.indexOf(',') + 1), preview, resolve, reject })
      this.run()
    })
  }
  private start() {
    const worker = spawn(this.program, [], { stdio: ['pipe', 'pipe', 'ignore'] })
    this.worker = worker
    const failed = () => {
      if (worker === this.worker)
        this.close(new Error('Text recognition did not complete. Please try again.'))
    }
    worker.on('error', failed)
    worker.stdin.on('error', failed)
    worker.on('exit', failed)
    createInterface({ input: worker.stdout }).on('line', (line) => {
      const task = this.active
      if (this.worker !== worker || !task) return
      try {
        const result: { lines: OCRLine[]; preview: boolean; failed: boolean } = JSON.parse(line)
        if (result.preview) {
          if (result.lines.length) task.preview(result.lines)
          return
        }
        if (result.failed) task.reject(new Error('macOS couldn’t recognize this page.'))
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
