import type { Clip, HighlightColor, Mark } from '../../shared/model'

export function markFromClip(
  bookId: string,
  clip: Clip,
  color: HighlightColor,
  note: string,
): Mark {
  return {
    bookId,
    id: crypto.randomUUID(),
    type: clip.kind === 'area' || clip.kind === 'image' ? 'clip' : note ? 'note' : 'highlight',
    quote: clip.text,
    chapter: clip.chapter ?? '',
    page: clip.page,
    offset: clip.offset,
    span: clip.span,
    boxes: clip.boxes,
    image: clip.image,
    note,
    color,
    created: Date.now(),
  }
}
