import type { Book, Chat, Mark, Message } from '../shared/model'

const quote = (text: string) =>
  text
    .split('\n')
    .map((l) => '> ' + l)
    .join('\n')
const title = (book: Book) => ['# ' + book.title, book.author].filter(Boolean).join('\n\n')
const image = (label: string, data: string) => '![' + label + '](' + data + ')'

export function exportMarkdown(book: Book, marks: Mark[], pageFor: (m: Mark) => number) {
  const sections = marks.map((mark) => {
    const location = 'Page ' + pageFor(mark) + (mark.chapter ? ' · ' + mark.chapter : '')
    return [
      '## ' + location,
      mark.type === 'bookmark' ? 'Bookmark' : '',
      mark.image ? image('Clipping', mark.image) : '',
      mark.quote ? quote(mark.quote) : '',
      mark.question ? '**Question**\n\n' + quote(mark.question) : '',
      mark.answerId ? '**Saved Codex answer**' : '',
      mark.note,
      mark.canvas ? image('Canvas', mark.canvas.preview) : '',
    ]
      .filter(Boolean)
      .join('\n\n')
  })
  return [title(book), ...sections].join('\n\n') + '\n'
}

export function conversationMarkdown(book: Book, chat: Chat, messages: Message[]) {
  const sections = messages.map((message) => {
    const heading =
      message.role === 'user'
        ? 'You'
        : ['Codex', message.model, message.interrupted ? 'Interrupted' : '']
            .filter(Boolean)
            .join(' · ')
    const references =
      message.clips?.map((clip) =>
        [
          '**' + clip.label + (clip.chapter ? ' · ' + clip.chapter : '') + '**',
          clip.text ? quote(clip.text) : '',
          clip.image ? image('Attached image', clip.image) : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      ) ?? []
    const visuals =
      message.visuals?.map(({ html }) => {
        // Keep even embedded Markdown fences inside an inert HTML code block.
        let length = 3
        for (const run of html.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1)
        const fence = '`'.repeat(length)
        return [fence + 'html', html, fence].join('\n')
      }) ?? []
    return ['### ' + heading, ...references, ...visuals, message.text].join('\n\n')
  })
  return [title(book), '## ' + chat.title, ...sections].join('\n\n') + '\n'
}
