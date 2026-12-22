import { readFile } from 'node:fs/promises'
import { test, expect } from './app'

test('quotes only the selected part of a reply and returns to it after restarting', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Math sample')
  const composer = r.label('Question for Codex')
  await composer.fill('Can you justify this?')
  const answer = r.page.locator('.chat-answer .chat-markdown')
  await answer.locator('strong').dblclick()
  await r.button('Quote in chat').click()
  await expect(composer).toHaveValue('Can you justify this?')
  await expect(composer).toBeFocused()
  await expect(r.button('Preview Codex quote')).toHaveText('“math”')
  await r.button('Preview Codex quote').click()
  await expect(r.page.locator('.ref-body blockquote')).toHaveText('math')
  await expect(r.page.locator('.ref-title')).not.toContainText('Go to page')
  await r.page.keyboard.press('Escape')
  await r.button('Remove Codex quote').click()
  await expect(r.button('Preview Codex quote')).toHaveCount(0)
  await expect(composer).toBeFocused()
  await composer.blur()

  // Include emphasis, a typeset equation and a linked citation, but leave
  // out the opening word and the next paragraph.
  await answer
    .locator('p')
    .first()
    .evaluate((p) => {
      const range = document.createRange()
      range.selectNodeContents(p)
      range.setStart(p.firstChild!, 5)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
    })
  await expect(r.button('Quote in chat')).toBeVisible()
  await r.page.keyboard.press('Control+Enter')
  const excerpt = 'is math $x^2 + y^2 = z^2$ [p. 1].'
  await expect(r.button('Preview Codex quote')).toHaveText('“is math…”')
  await r.button('Send question').click()
  // A streaming placeholder can appear before the CLI receives the question.
  await expect(r.page.locator('.chat-answer[aria-busy="false"]')).toHaveCount(2)
  const sent = (await r.audit()).filter((e) => e.type === 'question').at(-1)
  expect(sent.question).toBe('Can you justify this?')
  expect(sent.references).toEqual([
    { kind: 'reply', name: 'Codex quote', reference: 1, text: excerpt },
  ])
  await r.restart()
  await r.open('Harbor Almanac')
  await r.button('Preview Codex quote').click()
  await expect(r.page.locator('.ref-body blockquote')).toContainText('is math')
  await expect(r.page.locator('.ref-body annotation')).toHaveText('x^2 + y^2 = z^2')
  await expect(r.page.locator('.ref-body blockquote')).toContainText('[p. 1].')
  await r.button('Show reply').click()
  await expect
    .poll(() =>
      r.page.evaluate(() => CSS.highlights.get('folio-reply')?.values().next().value?.toString()),
    )
    .toMatch(/^is math .*p\. 1\.$/)
  await r.button('Preview Codex quote').click()
  await r.button('Use in next question').click()
  await expect(r.button('Remove Codex quote')).toBeVisible()
  await r.button('New chat').click()
  await expect(r.page.locator('.chat-welcome')).toBeVisible()
  await expect(r.button('Remove Codex quote')).toHaveCount(0)
})

test('keeps the right source when two replies say the same thing and exports a pinned quote', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('First claim')
  await r.ask('Second claim')
  const replies = r.page.locator('.chat-answer')
  const word = replies.last().locator('strong')
  await word.dblclick()
  await r.button('Quote in chat').click()
  await word.dblclick()
  await r.button('Quote in chat').click()
  await expect(r.button('Remove Codex quote')).toHaveCount(1)
  await r.button('Preview Codex quote').click()
  await r.button('Keep for follow-ups').click()
  await r.ask('How certain are you?')
  await r.go(2)
  await r.ask('Compare to this')
  const questions = (await r.audit()).filter((e) => e.type === 'question')
  for (const q of questions.slice(-2))
    expect(q.references).toEqual([
      { reference: 1, name: 'Codex quote', kind: 'reply', text: 'here' },
    ])
  expect(questions.at(-1).earlierConversation.at(-2).text).toContain('[Quoted Codex reply] here')
  await r.page.locator('.composer .ref-button').click()
  await r.button('Show reply').click()
  await expect
    .poll(() =>
      replies.nth(1).evaluate((reply) => {
        const range = CSS.highlights.get('folio-reply')?.values().next().value
        return !!range && reply.contains(range.startContainer)
      }),
    )
    .toBe(true)
  const path = r.path('Follow-ups.md')
  await r.saveTo(path)
  await r.button('Chat history').click()
  await r.button('Export current chat…').click()
  await expect
    .poll(() => readFile(path, 'utf8').catch(() => undefined))
    .toContain('**Codex quote**\n\n> here')
})

test('keeps copy selection separate from quoting and dismisses it before the chat', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Something to select')
  const p = r.page
  await p.locator('.chat-question .rich-text p').dblclick()
  await expect(r.button('Quote in chat')).toHaveCount(0)
  await p.locator('.chat-answer strong').dblclick()
  await expect(r.button('Quote in chat')).toBeVisible()
  expect(await p.evaluate(() => getSelection()?.toString().trim())).toBe('here')
  await p.keyboard.press('Escape')
  await expect(r.button('Quote in chat')).toHaveCount(0)
  await expect(r.button('Close chat')).toBeVisible()
  await expect(r.button('Remove Codex quote')).toHaveCount(0)
})
