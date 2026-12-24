import { test, expect } from './app'

const newChatKeys = process.platform === 'darwin' ? 'Control+N' : 'Control+Shift+J'

test('starts a new Codex chat from the book or composer and keeps unsent drafts', async ({
  reader: r,
}) => {
  const p = r.page
  const field = r.label('Question for Codex')
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await field.fill('An unsent first question')
  await r.button('Close chat').click()
  await r.button('Back to library').click()
  await r.open('The Great Gatsby')
  await p.keyboard.press(newChatKeys)
  await expect(field).toBeFocused()
  await expect(field).toBeEditable()
  await expect(field).toHaveValue('')
  await expect(r.button('New chat')).toHaveAttribute('aria-keyshortcuts', newChatKeys)
  await r.ask('About the green light')
  await field.fill('Unfinished follow-up')
  await field.press(newChatKeys)
  await expect(p.locator('.chat-welcome')).toBeVisible()
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('')
  await r.button('Chat history').click()
  await expect(p.locator('.history-entry')).toHaveCount(2)
  await p.locator('.history-entry .grow').getByText('About the green light').click()
  await expect(field).toHaveValue('Unfinished follow-up')
  await r.button('Chat history').click()
  await p.locator('.history-entry .grow').getByText('An unsent first question').click()
  await expect(field).toHaveValue('An unsent first question')
})

test('ignores the new chat shortcut in dialogs and during a reply', async ({ reader: r }) => {
  await r.pdf()
  await r.button('Settings').click()
  await r.page.keyboard.press(newChatKeys)
  await r.button('Close').click()
  await r.button('Ask Codex').click()
  await r.ask('Hold reply')
  await expect(r.button('New chat')).toBeDisabled()
  await r.label('Question for Codex').fill('Still writing')
  await r.page.keyboard.press(newChatKeys)
  await r.button('Stop answer').click()
  await expect(r.button('New chat')).toBeEnabled()
  await expect(r.page.locator('.chat-question')).toContainText('Hold reply')
  await expect(r.label('Question for Codex')).toHaveValue('Still writing')
})

test('sends the chosen model, effort, speed and references, then follows a citation', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.button('Model, Test One').click()
  await p.getByRole('menuitem', { name: /Test Two/ }).click()
  await r.button('Reasoning, Low').click()
  await r.menu('Extra high').click()
  await r.button('Speed, Standard').click()
  await p.getByRole('menuitem', { name: /Ultrafast/ }).click()
  await r.ask('Inspect second')
  await expect(p.locator('.chat-answer')).toContainText('Seventeen seals')
  const events = await r.audit()
  expect(events[0]).toMatchObject({
    methods: [
      'read_pages',
      'search_book',
      'book_contents',
      'view_page',
      'html_preview',
      'html_render',
    ],
    environment: [],
    ephemeral: true,
    sandbox: 'read-only',
    policy: 'never',
  })
  expect(events[1]).toMatchObject({
    model: 'fixture-two',
    effort: 'xhigh',
    speed: 'ultrafast',
    openPage: 1,
    references: [{ page: 1, text: expect.stringContaining('spring expedition') }],
  })
  expect(events[2].text).toContain('turquoise')
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
  await r.ask('Page three')
  await expect(p.locator('.chat-answer').last()).toContainText('scanned diagram')
  const second = await r.audit()
  expect(second.at(-1)).toMatchObject({ success: true, hasImage: true })
  expect(second.at(-2).earlierConversation[1].text).toContain('Seventeen seals')
  await r.button('New chat').click()
  await expect(p.locator('.chat-welcome')).toBeVisible()
  await r.ask('Find seals')
  await expect(p.locator('.chat-answer')).toContainText('Seventeen seals')
  await r.button('Chat history').click()
  await expect(p.locator('.history-entry')).toHaveCount(2)
  await p.locator('.history-entry button.grow').filter({ hasText: 'Inspect second' }).click()
  await expect(p.locator('.chat-answer')).toHaveCount(2)
  await r.button('Chat history').click()
  await p
    .locator('.history-entry')
    .filter({ hasText: 'Find seals' })
    .getByLabel('Delete chat')
    .click()
  await r.button('Delete').click()
  await r.button('Back to library').click()
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Speed, Ultrafast')).toBeVisible()
  await expect(r.page.locator('.chat-answer')).toHaveCount(2)
  await r.button('Chat history').click()
  await expect(r.page.locator('.history-entry')).toHaveCount(1)
})

test('copies the original question and answer without their reference chips', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  const question = 'Explain **this step**.\n\nWhy is $x^2 \\ge 0$?'
  await r.label('Question for Codex').fill(question)
  await r.button('Send question').click()
  await expect(r.button('Copy answer')).toBeVisible()
  await r.ask('A follow-up')
  await r.restart()
  await r.size(760, 540)
  await r.open('Harbor Almanac')
  await r.page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.body.dataset.copied = text
      },
    })
  })

  const first = r.page.locator('.chat-question').first()
  await expect(first.locator('math')).toHaveCount(1)
  await expect(first.locator('.chat-reference')).toBeVisible()
  const copy = first.getByRole('button', { name: 'Copy question' })
  await copy.focus()
  await expect(copy).toBeInViewport({ ratio: 1 })
  await copy.click()
  await expect(first.getByRole('button', { name: 'Copied' })).toBeVisible()
  const body = r.page.locator('body')
  await expect(body).toHaveAttribute('data-copied', question)
  await r.button('Copy answer').first().click()
  await expect(body).toHaveAttribute('data-copied', 'The answer is **here**. [p. 1]')
  await r.button('Copy question').last().press('Enter')
  await expect(body).toHaveAttribute('data-copied', 'A follow-up')
})

test('remembers Avoid spoilers for each book across chats and restarts', async ({ reader: r }) => {
  await r.button('Settings').click()
  await expect(r.page.getByRole('switch', { name: 'Search the open book' })).toBeVisible()
  await expect(r.page.getByRole('switch', { name: 'Avoid spoilers' })).toHaveCount(0)
  await r.button('Close').click()

  await r.pdf()
  await r.button('Ask Codex').click()
  await expect(r.button('Book access')).toHaveText('No spoilers')
  await r.allowSpoilers()
  await r.ask('Inspect second')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  await r.button('New chat').click()
  await r.ask('Read ahead')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  await r.button('Back to library').click()

  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await expect(r.button('Book access')).toHaveText('No spoilers')
  await r.go(1)
  await r.ask('Inspect second')
  expect((await r.audit()).at(-1)).toMatchObject({ success: false })

  await r.restart()
  await r.open('Harbor Almanac')
  await r.ask('Read ahead')
  expect((await r.audit()).at(-1)).toMatchObject({ success: true })
  await r.button('Book access').click()
  const toggle = r.page.getByRole('switch', { name: 'Avoid spoilers' })
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await toggle.click()
  await r.page.keyboard.press('Escape')
  await r.ask('Read ahead')
  expect((await r.audit()).at(-1)).toMatchObject({ success: false })
})

test('applies access controls to content and rejects later pages and tool requests', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Read ahead')
  const limited = await r.audit()
  expect(limited[1].contents).not.toContain('South jetty')
  expect(limited[2]).toMatchObject({ success: false })
  await r.button('Book access').click()
  await r.page.getByRole('switch', { name: 'Search the open book' }).click()
  await r.page.keyboard.press('Escape')
  await r.button('Remove current page').click()
  await r.ask('Inspect second')
  const privateEvents = await r.audit()
  expect(privateEvents.at(-3)).toMatchObject({
    type: 'thread',
    methods: ['html_preview', 'html_render'],
  })
  expect(privateEvents.at(-2)).toMatchObject({ references: [], images: 0 })
  expect(privateEvents.at(-2).contents).toBeUndefined()
  expect(privateEvents.at(-1)).toMatchObject({ success: false })
  await r.button('New chat').click()
  await r.button('Add a reference').click()
  await r.button('Add pages…').click()
  await r.page.locator('#attach-pages').fill('2–3')
  await expect(r.button('Add to question')).toBeDisabled()
})

test('handles multimodal and manual references, math, stop, and retry', async ({ reader: r }) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.button('Add a reference').click()
  await r.button('Add pages…').click()
  await p.locator('#attach-pages').fill('2-3')
  await r.button('Add to question').click()
  await expect(p.locator('.composer .chat-reference')).toHaveCount(2)
  await r.ask('Compare the diagram')
  expect((await r.audit()).at(-1)).toMatchObject({
    images: 1,
    references: [{ page: 2 }, { page: 3 }],
  })
  await r.ask('Math sample')
  await expect(p.locator('.chat-answer .katex')).toBeVisible()
  await expect(p.locator('.chat-answer img')).toHaveCount(0)
  await r.ask('Hold reply')
  await r.button('Stop answer').click()
  await expect(p.locator('.chat-problem')).toContainText('Reply stopped')
  await expect.poll(async () => (await r.audit()).at(-1)?.type).toBe('stop')
  await r.ask('Fail reply')
  await expect(p.locator('.chat-problem')).toContainText('Offline test')
  await r.button('Try again').click()
  await expect
    .poll(async () => (await r.audit()).filter((e) => e.question === 'Fail reply').length)
    .toBe(2)
  await r.ask('After interruption')
  await expect(p.locator('.chat-answer').last()).toContainText('The answer is here')
})

test('fits a compact window and keeps chat and reading controls reachable', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await expect(r.button('Speed, Standard')).toBeInViewport()
  for (const name of [
    'Back to library',
    'Reading settings',
    'Select area',
    'Close chat',
    'New chat',
    'Next page',
    'Book access',
    'Full access',
    'Question for Codex',
  ]) {
    await expect(r.label(name)).toBeInViewport()
  }
  const divider = r.page.getByRole('separator', { name: 'Resize chat' })
  await divider.press('ArrowRight')
  expect((await r.shelf()).settings.chatWidth).toBe(350)
  await r.ask('A small window')
  await expect(r.page.locator('.chat-answer')).toBeInViewport()
  await r.button('Close chat').click()
  await expect(r.button('Ask Codex')).toBeVisible()
  await r.button('Next page').click()
  await r.button('Ask Codex').click()
  await expect(r.page.locator('.chat-answer')).toBeVisible()
})

test.describe('offline reading', () => {
  test.use({ signedOut: true })
  test('an unsigned-in CLI leaves the book readable', async ({ reader: r }) => {
    await r.open('Frankenstein')
    await r.button('Ask Codex').click()
    await expect(r.page.locator('.codex-error')).toContainText('codex login')
    await expect(r.button('Send question')).toBeDisabled()
    const where = await r.button('Go to page').innerText()
    await r.button('Next page').click()
    await expect(r.button('Go to page')).not.toHaveText(where)
  })
})

test('pins a preview, reuses it on another page and saves an answer with its source', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.button('Preview current page').click()
  await expect(p.locator('.ref-body')).toContainText('The first evening')
  await r.button('Pin page').click()
  await r.go(2)
  await expect(p.locator('.composer .ref-button')).toHaveText('Page 1')
  await r.ask('About the first evening')
  expect((await r.audit()).at(-1)).toMatchObject({ openPage: 2, references: [{ page: 1 }] })
  await r.button('Save answer to Notes').click()
  await expect(r.label('Note')).toContainText('The answer is')
  await r.button('Save').click()
  await expect(r.button('Edit saved answer')).toBeVisible()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await expect(p.locator('.answer-question')).toHaveText('About the first evening')
  await p.locator('.saved-main').click()
  await expect(r.sheet(1)).toBeVisible()
  await p.locator('.chat-question .ref-button').click()
  await r.button('Use in next question').click()
  await expect(p.locator('.composer .removable')).toHaveCount(1)
})

test('links an ebook quote to its passage after narrowing the pane and changing type size', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('Meditations')
  const page = await r.button('Go to page').innerText()
  const ref = p.locator('.flow-book a[data-noteref]').first()
  await ref.click()
  await expect(p.locator('.footnote-text')).toContainText('Annius Verius')
  await expect(r.button('Go to page')).toHaveText(page)
  await r.button('Open footnote').click()
  await expect(r.button('Go to page')).not.toHaveText(page)
  await r.button('Return to previous location').click()
  await ref.click()
  await p.locator('.footnote-preview .ask-selection').click()
  await r.ask('Explain the note')
  expect((await r.audit()).at(-1).references[0].text).toContain('Annius Verius')
  await r.button('Close chat').click()
  const sentence = p
    .locator('.flow-book p')
    .filter({ hasText: 'From the reputation and remembrance' })
    .first()
  await sentence.click({ button: 'right' })
  await p.locator('.ask-toggle').click()
  await expect(p.locator('.composer .removable')).toBeVisible()
  await r.ask('Explain the selected words')
  await r.size(855, 650)
  await r.button('Reading settings').click()
  await r.button('Increase text size').click()
  await p.keyboard.press('Escape')
  await r.go(1)
  await p.locator('.chat-answer .page-link').last().click()
  await expect(sentence).toBeInViewport()
  await expect.poll(() => p.evaluate(() => CSS.highlights.has('rillo-find'))).toBe(true)
})

test('keeps book lookups bounded to the page as it was when the question was sent', async ({
  reader: r,
}) => {
  const path = await r.newDocument(
    Array.from(
      { length: 300 },
      (_, i) =>
        'Station ' +
        i +
        '. In the morning the keeper counted ' +
        (i + 32) +
        ' striped sailboats outside the harbor.',
    ).join('\n\n'),
    'Journal.txt',
  )
  await r.import(path)
  await r.size(830, 610)
  await r.open('Journal')
  await r.button('Ask Codex').click()
  await r.go(2)
  await r.label('Question for Codex').fill('Check after reflow')
  await r.button('Send question').click()
  await expect(r.button('Stop answer')).toBeVisible()
  await expect.poll(async () => (await r.audit()).at(-1)?.type).toBe('question')
  await r.size(1440, 975)
  await expect(r.button('Stop answer')).toHaveCount(0)
  const trace = await r.audit()
  expect(trace[1].openPage).toBe(2)
  const original = trace[1].references[0].text
  expect(original.length).toBeGreaterThan(50)
  expect(trace[2]).toMatchObject({ type: 'result', success: true, text: '[p. 2] ' + original })
})

test('renders whole illustrated or text-only EPUB pages as visual references', async ({
  reader: r,
}) => {
  await r.open('Alice’s Adventures in Wonderland')
  await r.button('Ask Codex').click()
  await expect(r.button('Model, Test One')).toBeVisible()
  for (let i = 0; i < 2; i++) {
    if (i === 1) await r.button('Next page').click()
    await r.attachPageImage()
    const preview = r.page.locator('.composer .ref-button img').nth(i)
    await expect(preview).toBeVisible()
    await expect
      .poll(() =>
        preview.evaluate((img) =>
          Math.max((img as HTMLImageElement).naturalWidth, (img as HTMLImageElement).naturalHeight),
        ),
      )
      .toBeGreaterThan(1500)
  }
  await r.ask('Compare the page layouts')
  const question = (await r.audit()).find((e) => e.type === 'question')
  expect(question.images).toBe(2)
  expect(question.references[0].text).toContain('Alice was beginning')
  // A taller reading area can move the watch onto the first page. The
  // second reference should still follow Alice down the rabbit-hole.
  expect(question.references[1].text).toContain('rabbit-hole')
  expect(question.references[0].text + ' ' + question.references[1].text).toContain(
    'waistcoat-pocket',
  )
  expect(question.references[0].page + 1).toBe(question.references[1].page)
})

test('saves a searchable page note and exports a named conversation with its references', async ({
  reader: r,
}) => {
  const { readFile } = await import('node:fs/promises')
  await r.pdf()
  await r.go(2)
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  await expect(r.button('Save')).toBeDisabled()
  await r.label('Note').fill('Compare the color of the pennant.')
  await r.button('Save').click()
  await expect(r.page.locator('.saved-note')).toContainText('Compare the color')
  await r.label('Search notes').fill('buoy')
  await expect(r.page.getByText('No matching notes')).toBeVisible()
  await r.label('Search notes').fill('PENNANT')
  await expect(r.page.locator('.saved-note')).toBeVisible()
  await r.page.keyboard.press('Escape')
  await expect(r.label('Search notes')).toHaveValue('')
  await r.page.keyboard.press('Escape')
  await r.button('Ask Codex').click()
  await r.ask('Inspect second')
  await r.button('Save answer to Notes').click()
  await r.button('Save').click()
  await r.button('Chat history').click()
  await r.button('Rename chat').click()
  await r.label('Chat title').fill('The marker at the jetty')
  await r.button('Rename').click()
  await r.button('Chat history').click()
  await expect(r.page.locator('.history-entry')).toContainText('The marker at the jetty')
  const out = r.path('Conversation.md')
  await r.saveTo(out)
  await r.button('Export current chat…').click()
  await expect
    .poll(() => readFile(out, 'utf8').catch(() => undefined))
    .toContain('Seventeen seals [p. 2]')
  expect(await readFile(out, 'utf8')).toContain('turquoise pennant')
  expect(await readFile(out, 'utf8')).toContain('The marker at the jetty')
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  const notes = r.path('Notes.md')
  await r.saveTo(notes)
  await r.button('Export').click()
  await expect
    .poll(() => readFile(notes, 'utf8').catch(() => undefined))
    .toContain('Inspect second')
  expect(await readFile(notes, 'utf8')).toContain('Compare the color of the pennant.')
})

test('links both ends of a page range and each item in a citation list, leaving code literal', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Compare pages')
  await expect(r.page.locator('.chat-answer .page-link')).toHaveCount(4)
  await expect(r.page.locator('.chat-answer code')).toHaveText('[p. 1]')
  await r.button('Go to cited page 3').click()
  await expect(r.sheet(3)).toBeVisible()
  await r.button('Go to cited page 5').click()
  await expect(r.sheet(5)).toBeVisible()
})

test('keeps book lookups with a reply and reopens the exact match from chat history', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.ask('Find seals')
  await r.button('Book lookups').click()
  await expect(r.page.locator('.lookup-name')).toHaveText('Searched “seals”')
  await r.button('Go to lookup on page 2').click()
  await expect(r.sheet(2)).toBeVisible()
  await r.ask('Page three')
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await r.button('Book lookups').last().click()
  await expect(r.page.locator('.lookup-name')).toHaveText('Viewed image')
  await r.button('Go to lookup on page 3').click()
  await expect(r.sheet(3)).toBeVisible()
})

test('checks the far end of a pinned EPUB page after the text is enlarged', async ({
  reader: r,
}) => {
  const p = r.page
  const path = await r.newDocument(
    Array.from(
      { length: 300 },
      (_, i) =>
        'Station ' +
        i +
        '. In the morning the keeper counted ' +
        (i + 32) +
        ' striped sailboats outside the harbor.',
    ).join('\n\n'),
    'Journal.txt',
  )
  await r.import(path)
  await r.open('Journal')
  await r.button('Ask Codex').click()
  await r.button('Preview current page').click()
  await r.button('Pin page').click()
  await r.size(810, 590)
  await r.label('Question for Codex').fill('Read this pin')
  await r.button('Send question').click()
  await expect(p.getByText('A reference extends past', { exact: false })).toBeVisible()
  expect(await r.audit()).toEqual([])
  await r.button('Remove Page 1').click()
  await r.ask('Read this shorter page')
  expect((await r.audit()).find((e) => e.type === 'question').references[0].page).toBe(1)
})

test('keeps only pinned images attached to follow-up questions and clears them for new chats', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await expect(r.button('Model, Test One')).toBeVisible()
  await r.attachPageImage()
  const ref = p.locator('.composer .ref-button')
  await ref.click()
  await r.button('Keep for follow-ups').click()
  await expect(ref.locator('.pin-symbol')).toBeVisible()
  await r.ask('What is in this figure?')
  await r.go(2)
  await expect(ref).toContainText('Page 1')
  await r.ask('What about the bottom left?')
  const questions = (await r.audit()).filter((e) => e.type === 'question')
  expect(questions).toMatchObject([
    { images: 1, openPage: 1, references: [{ page: 1 }] },
    { images: 1, openPage: 2, references: [{ page: 1 }] },
  ])
  await ref.click()
  await r.button('Unpin after next question').click()
  await expect(ref.locator('.pin-symbol')).toHaveCount(0)
  await r.ask('One more thing')
  await expect(r.button('Preview current page')).toHaveText('Page 2')
  await r.button('Preview current page').click()
  await r.button('Pin page').click()
  await r.button('New chat').click()
  await expect(r.button('Preview current page')).toHaveText('Page 2')
  await expect(ref.locator('.pin-symbol')).toHaveCount(0)
})

test('reloads a saved picture on demand, reuses it and embeds the actual image in a portable transcript', async ({
  reader: r,
}) => {
  const { readFile } = await import('node:fs/promises')
  await r.pdf()
  await r.go(3)
  await r.button('Ask Codex').click()
  await r.ask('About these markers')
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  const ref = r.page.locator('.chat-question .ref-button')
  await expect(ref.locator('img')).toHaveAttribute('src', /^rillo:\/\/app\/media\//)
  await ref.click()
  await expect
    .poll(() =>
      r.page.locator('.ref-img img').evaluate((i) => (i as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(500)
  await r.button('Use in next question').click()
  await r.go(4)
  await r.ask('And this image again?')
  const last = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(last).toMatchObject({ images: 1, openPage: 4, references: [{ page: 3 }] })
  const exportPath = r.path('Saved.md')
  await r.saveTo(exportPath)
  await r.button('Chat history').click()
  await r.button('Export current chat…').click()
  await expect
    .poll(() =>
      readFile(exportPath, 'utf8')
        .then((md) => md.match(/data:image\/jpeg;base64,/g)?.length)
        .catch(() => 0),
    )
    .toBe(2)
  expect(await readFile(exportPath, 'utf8')).not.toContain('rillo://')
})

test('keeps an interrupted reply with its book, restores the citation, and retries the same question once', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.label('Question for Codex').fill('First attempt is interrupted')
  await r.button('Send question').click()
  await expect(r.page.locator('.stream-answer')).toContainText('Partial evidence')
  await r.button('Back to library').click()
  await expect.poll(async () => (await r.audit()).filter((e) => e.type === 'stop').length).toBe(1)
  await r.open('Meditations')
  await r.button('Ask Codex').click()
  await expect(r.page.locator('.chat-welcome')).toBeVisible()
  await r.ask('Only about this work')
  const later = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(later.earlierConversation).toEqual([])
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.page.locator('.chat-answer')).toContainText('Partial evidence')
  await expect(r.page.locator('.chat-answer')).toContainText('Partial reply')
  await expect(r.button('Go to cited page 1')).toBeVisible()
  await r.button('Try again').click()
  await expect(r.page.locator('.chat-answer').last()).toContainText('The complete answer')
  await expect(r.page.locator('.chat-question')).toHaveCount(1)
  const attempts = (await r.audit()).filter((e) => e.question === 'First attempt is interrupted')
  expect(attempts).toHaveLength(2)
  expect(attempts[1].earlierConversation).toEqual([])
  expect(attempts[1].references).toEqual(attempts[0].references)
  await r.button('Back to library').click()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.page.locator('.chat-answer')).toHaveCount(2)
  await expect(r.button('Try again')).toHaveCount(0)
})

test('permits a retry when closing the window before the first token of an answer', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Hold reply')
  await expect.poll(async () => (await r.audit()).at(-1)?.question).toBe('Hold reply')
  await r.restart()
  await r.open('Harbor Almanac')
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Try again')).toBeEnabled()
  await r.button('Try again').click()
  await expect
    .poll(async () => (await r.audit()).filter((e) => e.question === 'Hold reply').length)
    .toBe(2)
  await r.button('Stop answer').click()
  await expect(r.page.locator('.chat-question')).toHaveCount(1)
})

test('clears only a deleted conversation’s draft and pinned pictures', async ({ reader: r }) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('First thread')
  await r.button('New chat').click()
  await r.ask('Second thread')
  await r.button('New chat').click()
  await r.attachPageImage()
  await r.ask('Illustration thread')
  await r.page.locator('.chat-question .ref-button').click()
  await r.button('Use in next question').click()
  await r.page.locator('.composer .ref-button').click()
  await r.button('Keep for follow-ups').click()
  await r.label('Question for Codex').fill('Question in progress')
  const remove = async (title: string) => {
    await r.button('Chat history').click()
    await r.page
      .locator('.history-entry')
      .filter({ hasText: title })
      .getByLabel('Delete chat')
      .click()
    await r.button('Delete').click()
  }
  await remove('Second thread')
  await expect(r.label('Question for Codex')).toHaveValue('Question in progress')
  await expect(r.page.locator('.composer .pin-symbol')).toBeVisible()
  await remove('Illustration thread')
  await expect(r.page.locator('.chat-question')).toContainText('First thread')
  await expect(r.label('Question for Codex')).toHaveValue('')
  await expect(r.button('Preview current page')).toBeVisible()
  await expect(r.page.locator('.composer .pin-symbol')).toHaveCount(0)
  await r.ask('Continue with text')
  expect((await r.audit()).filter((e) => e.type === 'question').at(-1)).toMatchObject({ images: 0 })
})

test('drops late page images when switching chats before the image is ready', async ({
  reader: r,
}) => {
  await r.open('Meditations')
  await r.button('Ask Codex').click()
  await r.ask('Existing question')
  await r.page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.startsWith('data:image/svg+xml')) {
        document.documentElement.dataset.waiting = 'true'
        await new Promise((resolve) =>
          window.addEventListener('release-image', resolve, { once: true }),
        )
      }
      await decode.call(this)
    }
  })
  await r.attachPageImage()
  await r.page.locator('html[data-waiting=true]').waitFor()
  await r.page.keyboard.press('Escape')
  await r.button('New chat').click()
  await expect(r.page.locator('.chat-welcome')).toBeVisible()
  await r.page.evaluate(() => window.dispatchEvent(new Event('release-image')))
  await r.page.waitForTimeout(140)
  await expect(r.button('Preview current page')).toBeVisible()
  await r.ask('Read from this page')
  expect((await r.audit()).filter((e) => e.type === 'question').at(-1)).toMatchObject({ images: 0 })
})

test('attaches a search result without leaving the current page and highlights its citation', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.allowSpoilers()
  await r.label('Question for Codex').fill('Inspect second')
  await r.button('Search book').click()
  await expect(r.label('Search in book')).toBeFocused()
  await r.label('Search in book').fill('turquoise')
  await r.button('Ask Codex about match 1').click()
  await expect(r.sheet(1)).toBeVisible()
  await expect(r.label('Question for Codex')).toHaveValue('Inspect second')
  await expect(r.button('Preview Passage · p. 2')).toBeVisible()
  await r.button('Preview Passage · p. 2').click()
  await expect(p.locator('.ref-body mark')).toHaveText('turquoise')
  await expect(p.locator('.ref-body mark')).toBeInViewport()
  await p.keyboard.press('Escape')
  await r.button('Send question').click()
  await expect(p.locator('.chat-answer')).toContainText('Seventeen seals')
  const events = await r.audit()
  expect(events[1].openPage).toBe(1)
  expect(events[1].references).toMatchObject([
    { page: 2, matchedText: 'turquoise', text: expect.stringContaining('turquoise pennant') },
  ])
  await r.button('Go to cited page 2').click()
  await expect(r.sheet(2)).toBeVisible()
  await expect
    .poll(() => p.evaluate(() => [...(CSS.highlights.get('rillo-find') ?? [])][0]?.toString()))
    .toBe('turquoise')
})

test('keeps pages after the spoiler boundary out of search attachments', async ({ reader: r }) => {
  const path = await r.newDocument(
    'A green lantern was lit. ' +
      'Wind along the shore. '.repeat(190) +
      'There was a secret in the last letter.',
    'Letters.txt',
  )
  await r.import(path)
  await r.size(805, 586)
  await r.open('Letters')
  await r.button('Ask Codex').click()
  await r.button('Search book').click()
  await r.label('Search in book').fill('secret')
  await r.button('Ask Codex about match 1').click()
  await expect(r.page.locator('.toast')).toContainText('Avoid spoilers')
  await r.label('Search in book').fill('lantern')
  await r.button('Ask Codex about match 1').click()
  await expect(r.button('Preview Passage · p. 1')).toBeVisible()
  await r.ask('About the passage')
  const evt = (await r.audit()).find((e) => e.type === 'question')
  expect(evt.references[0].text).toContain('green lantern')
  expect(evt.references[0].text).not.toContain('secret')
  expect(evt.references[0].text.length).toBeLessThan(800)
})

test('shares the selected words after the chat reflows a paragraph past the spoiler boundary', async ({
  reader: r,
}) => {
  const excerpt = 'Independent increments and continuous paths. '.repeat(24).trim()
  const file = await r.newDocument(excerpt + '\n\n' + 'Later chapter. '.repeat(500), 'Seminar.md')
  await r.import(file)
  const book = (await r.shelf()).books.find((b) => b.name === 'Seminar.md')!
  await r.open(book.title)
  await r.page
    .locator('.flow-book p')
    .first()
    .click({ button: 'right', position: { x: 12, y: 8 } })
  await r.page.locator('.selection-menu .ask-selection').click()
  await r.size(810, 590)
  await expect(r.button('Book access')).toContainText('No spoilers')
  await r.ask('Inspect second')
  const events = await r.audit()
  const sent = events.find((e) => e.type === 'question')
  expect(sent.openPage).toBe(1)
  expect(sent.references).toHaveLength(1)
  expect(sent.references[0].text).toBe(excerpt)
  expect(events.at(-1)).toMatchObject({ type: 'result', success: false })
})

test('streams only complete reply blocks, renders math and keeps final citations', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.label('Question for Codex').fill('Stream in blocks')
  await r.button('Send question').click()
  const live = r.page.locator('.stream-answer .chat-markdown')
  await expect(live).toContainText('First paragraph.')
  await expect(live).not.toContainText('Second frag')
  await live.locator('p').first().selectText()
  await r.button('Quote in chat').click()
  await expect(r.button('Remove Codex quote')).toBeVisible()
  await expect(live).toContainText('Second fragment.')
  await expect(live).not.toContainText('W_t')
  await expect(live.locator('.katex-display')).toHaveCount(1)
  await expect(live.locator('li')).toHaveText(['One'])
  await expect(r.button('Stop answer')).toHaveCount(0)
  const answer = r.page.locator('.chat-answer')
  await expect(answer).toHaveCount(1)
  await expect(answer.locator('li')).toHaveText(['One', 'Two'])
  await expect(answer.locator('.katex-display')).toHaveCount(1)
  await expect(r.button('Go to cited page 1')).toBeVisible()
  await expect(answer).toContainText('Done.')
  await r.button('Preview Codex quote').click()
  await expect(r.page.locator('.quoted-reply')).toHaveText('First paragraph. [p. 1]')
  await r.button('Show reply').click()
  await expect.poll(() => r.page.evaluate(() => CSS.highlights.has('rillo-reply'))).toBe(true)
})
