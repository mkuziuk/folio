import { test, expect } from './app'

test('edits one of several formulas on a single line and retains the source passage', async ({
  reader: r,
}) => {
  const p = r.page
  await r.open('Moby Dick')
  const book = (await r.shelf()).books.find((b) => b.title === 'Moby Dick')!
  const paragraph = p.locator('.flow-book p').filter({ hasText: 'Call me Ishmael.' }).first()
  const point = await paragraph.evaluate((el) => {
    const box = el.getClientRects()[0]
    return { x: box.x + 25, y: box.y + 13 }
  })
  await p.mouse.click(point.x, point.y, { button: 'right' })
  await r.button('Add note').click()
  await expect(r.label('Note page number')).toHaveCount(0)
  const note = r.label('Note')
  await expect(note).toBeFocused()
  await p.keyboard.type('Compare $a$ and $b$.')
  await expect(note.locator('.live-formula')).toHaveCount(2)
  await expect(note.locator('.active-formula')).toHaveCount(0)
  await note.locator('.live-formula').first().click()
  await expect(note.locator('.active-formula')).toHaveAttribute('data-tex', 'a')
  await p.keyboard.type('2')
  await expect(note.locator('.active-formula')).toHaveAttribute('data-tex', '2a')
  await expect(note.locator('.live-formula:not(.active-formula)')).toHaveAttribute('data-tex', 'b')
  await p.keyboard.press('Meta+z')
  await expect(note.locator('.active-formula')).toHaveAttribute('data-tex', 'a')
  await p.keyboard.press('End')
  await p.keyboard.press('Enter')
  await r.button('Formula').click()
  await expect(note.locator('.active-formula')).toHaveAttribute('data-tex', 'x')
  await p.keyboard.type(String.raw`\frac{3}{2}`)
  await expect(note.locator('.active-formula .mfrac')).toHaveCount(1)
  await p.keyboard.press('Meta+s')
  await expect(p.locator('.note-editor')).toHaveCount(0)
  await expect
    .poll(() => r.marks(book.id))
    .toMatchObject([
      {
        type: 'note',
        quote: expect.stringContaining('Call me Ishmael.'),
        note: 'Compare $a$ and $b$.\n$\\frac{3}{2}$',
      },
    ])
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await p.locator('.saved-note').click()
  await expect(p.locator('.note-reading math')).toHaveCount(3)
  await expect(p.locator('.note-source')).toContainText('Call me Ishmael.')
})

test('handles a typed double-dollar expression and a question with inline TeX', async ({
  reader: r,
}) => {
  const p = r.page
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.label('Question for Codex').fill(String.raw`Why is \(x^2\) positive?`)
  await r.button('Send question').click()
  await expect(p.locator('.chat-question math')).toHaveCount(1)
  await expect(r.button('Save answer to Notes')).toBeVisible()
  await r.button('Table of contents').click()
  await r.button('Notes').click()
  await r.button('Add page note').click()
  const note = r.label('Note')
  await p.keyboard.type(String.raw`$$x^2+y^2=z^2$$`)
  await expect(note.locator('.active-formula')).toHaveAttribute('data-tex', 'x^2+y^2=z^2')
  await p.keyboard.press('Enter')
  await p.keyboard.type('Check the identity.')
  await expect(note.locator('.rendered-display')).toHaveCount(1)
  await r.button('Read').click()
  await expect(p.locator('.note-reading .katex-display')).toHaveCount(1)
  await p.locator('.note-reading .katex-display').click()
  await expect(r.button('Copy LaTeX')).toBeVisible()
  await p.keyboard.press('Escape')
  await expect(r.button('Save')).toBeVisible()
  await r.button('Save').click()
  await expect(p.locator('.saved-note')).toContainText('Check the identity.')
})
