import { useEffect, useState } from 'react'
import type { Book, Library } from '../../shared/model'
import type { BookSource, FlowSource } from '../books/types'

type Entry = { id: string; revision: string; source: FlowSource }
const revision = (book: Book) => [book.contentHash ?? book.id, book.editId].join('/')

function withinImageBudget(content: HTMLElement) {
  // A chapter can contain hundreds of tiny equation images. Bound decoded
  // pixels as well as object count so large photos are evicted much sooner.
  const images = content.querySelectorAll<HTMLImageElement>('img[src]')
  if (images.length > 2048) return false
  let pixels = 0
  for (const image of images) {
    const width = image.naturalWidth || Number(image.getAttribute('width'))
    const height = image.naturalHeight || Number(image.getAttribute('height'))
    if (!width || !height) return false
    pixels += width * height
    if (pixels > 8_000_000) return false
  }
  return true
}

// Returning to the shelf briefly should not require reparsing the whole
// archive. Retain at most one detached, sanitized book and no reading room,
// chat session, password, permission state or event listeners.
export class RecentBook {
  private entry?: Entry
  private timer?: number

  clear() {
    clearTimeout(this.timer)
    this.entry?.source.dispose()
    this.entry = undefined
  }

  check(library?: Library) {
    if (!this.entry) return
    const saved = library?.books.find((b) => b.id === this.entry?.id)
    if (!saved || revision(saved) !== this.entry.revision) this.clear()
  }

  take(book: Book) {
    const entry = this.entry
    if (entry?.id === book.id && entry.revision === revision(book)) {
      clearTimeout(this.timer)
      this.entry = undefined
      return entry.source
    }
    this.clear()
  }

  release(book: Book, source: BookSource) {
    this.clear()
    if (
      source.kind !== 'flow' ||
      !source.sectioned ||
      (book.contentSize ?? book.size) > 32 * 1024 * 1024 ||
      source.deferred.size > 16000 ||
      source.content.getElementsByTagName('*').length > 80000 ||
      !withinImageBudget(source.content)
    ) {
      source.dispose()
      return
    }
    this.entry = { id: book.id, revision: revision(book), source }
    this.timer = window.setTimeout(() => this.clear(), 60_000)
  }
}

export function useRecentBook(library?: Library) {
  const [recent] = useState(() => new RecentBook())
  useEffect(() => () => recent.clear(), [recent])
  useEffect(() => recent.check(library), [library, recent])
  return recent
}
