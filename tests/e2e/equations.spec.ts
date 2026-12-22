import type { Locator } from '@playwright/test'
import { test, expect, type ReaderApp } from './app'

// Chromium can keep a wheel gesture latched to the original scroller until
// its animation ends. Wait for that scroll to finish before changing axes.
async function wheel(target: Locator, scroller: Locator, horizontal = false) {
  await target.hover()
  const motion = await scroller.evaluateHandle((el, horizontal) => {
    const position = () => (horizontal ? el.scrollLeft : el.scrollTop)
    const start = position()
    const result = { distance: 0 }
    const finish = () => {
      if (position() === start) return
      result.distance = position() - start
      el.removeEventListener('scrollend', finish)
    }
    el.addEventListener('scrollend', finish)
    return result
  }, horizontal)
  await target.page().mouse.wheel(horizontal ? 86 : 0, horizontal ? 0 : 76)
  await expect.poll(() => motion.evaluate((result) => result.distance)).toBeGreaterThan(30)
  await motion.dispose()
}

async function scrollOver(equation: Locator, scroller: Locator) {
  // Put the pointer on the formula itself. Synthetic dispatchEvent misses
  // Chromium's native scroll chaining, which is the behavior under test.
  await equation.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await wheel(equation, scroller)
  expect(await equation.evaluate((el) => el.scrollTop)).toBe(0)
}

async function changeLayout(r: ReaderApp, name: string) {
  await r.button('Reading settings').click()
  await r.button(name).click()
  await r.page.keyboard.press('Escape')
}

test('scrolls Markdown over short and wide formulas and only pans when the columns need it', async ({
  reader: r,
}) => {
  const expression = Array.from(
    { length: 10 },
    (_, i) => '\\frac{a_{' + i + '}}{b_{' + i + '}}',
  ).join(' + ')
  const lines = [
    '# Study notes',
    'Line with $x+3$ and an inline fraction $\\frac{1}{x+4}$.',
    '$$\nx+1=2\n$$',
    '$$\n' + expression + '\n$$',
    'Text after the equation.\n\n'.repeat(60),
  ]
  await r.finder(await r.newDocument(lines.join('\n\n'), 'test.md'))
  const clip = r.page.locator('.flow-clip')
  const eq = r.page.locator('.flow-book [data-equation="block"]')
  await expect(eq).toHaveCount(2)
  await expect(r.page.locator('.flow-book [data-pan]')).toHaveCount(0)
  await eq.first().hover()
  await r.page.mouse.wheel(0, 80)
  await expect(r.button('Go to page')).toHaveText(/^2 of /)
  await r.go(1)
  await changeLayout(r, 'Scroll')
  await scrollOver(r.page.locator('.flow-book [data-equation="inline"]').last(), clip)
  await scrollOver(eq.first(), clip)
  await r.size(810, 650)
  await r.button('Ask Codex').click()
  const wide = r.page.getByRole('region', { name: 'Scrollable equation' })
  await expect(wide).toHaveCount(1)
  await scrollOver(wide, clip)
  await wheel(wide, wide, true)
  await r.button('Close chat').click()
  await expect(wide).toHaveCount(0)
  await expect.poll(() => eq.last().evaluate((e) => e.scrollLeft)).toBe(0)
  await scrollOver(eq.last(), clip)
})

test('expands tall proofs in scroll mode and keeps the last line reachable on a single page', async ({
  reader: r,
}) => {
  await r.size(850, 605)
  const equations = Array.from({ length: 34 }, (_, n) => 'x_{' + n + '}&=a+b').join('\\\\')
  await r.finder(
    await r.newDocument(
      '$$\n\\begin{aligned}' +
        equations +
        '\\end{aligned}\n$$\n\n' +
        'After the proof.\n\n'.repeat(40),
      'proof.md',
    ),
  )
  const math = r.page.locator('.flow-book [data-equation]')
  await expect(math).toHaveAttribute('data-pan-y', '')
  await wheel(math, math)
  await math.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await r.page.mouse.wheel(0, 90)
  await expect(r.button('Go to page')).toHaveText(/^2 of /)
  await r.go(1)
  await changeLayout(r, 'Scroll')
  await expect(math).not.toHaveAttribute('data-pan-y', '')
  expect(await math.evaluate((el) => el.clientHeight)).toBeGreaterThan(650)
  await scrollOver(math, r.page.locator('.flow-clip'))
})

test('keeps large inline math within chat and scrolls sideways only when needed', async ({
  reader: r,
}) => {
  await r.size(760, 540)
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.button('Settings').click()
  const increase = r.button('Increase chat font size')
  for (let i = 0; i < 14; i++) await increase.click()
  await r.page.keyboard.press('Escape')
  await r
    .label('Question for Codex')
    .fill('Explain $\\mathrm{Cov}(W_{t_1},W_{t_2},W_{t_3},W_{t_4},W_{t_5},W_{t_6})$ for $W_t$.')
  await r.button('Send question').click()
  await expect(r.page.locator('.chat-answer[aria-busy="false"]')).toHaveCount(1)
  await r.ask('Refine the partitions')
  const formulas = r.page.locator('.chat-question .katex')
  const log = r.page.locator('.chat-log')
  await expect(formulas).toHaveCount(2)
  await r.page.evaluate(() => document.fonts.ready)
  expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  const wide = formulas.first()
  const short = formulas.last()
  expect(await short.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  await scrollOver(short, log)
  await scrollOver(wide, log)
  await wheel(wide, wide, true)
  await scrollOver(wide, log)
})

test('scrolls Codex replies vertically over KaTeX and pans a long equation sideways', async ({
  reader: r,
}) => {
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Refine the partitions')
  // Keep the first proof away from the bottom even on tall desktops.
  await r.ask('Refine the partitions')
  const replies = r.page.locator('.chat-answer')
  await expect(replies).toHaveCount(2)
  await r.page.evaluate(() => document.fonts.ready)
  const equations = replies.first().locator('.katex-display')
  const log = r.page.locator('.chat-log')
  await expect(equations).toHaveCount(6)
  await scrollOver(equations.nth(4), log)
  const wide = equations.last()
  await scrollOver(wide, log)
  await wheel(wide, wide, true)
  // A horizontal pan must not obstruct the next vertical gesture.
  await scrollOver(wide, log)
  await wide.click()
  await expect(r.page.getByRole('region', { name: 'Enlarged equation' })).toBeVisible()
  await r.page.keyboard.press('Escape')
  // The floating control is also part of the chat's vertical scroll chain.
  const latest = r.button('Scroll to latest reply')
  await expect(latest).toBeInViewport()
  await wheel(latest, log)
  await latest.click()
  await expect(latest).toHaveCount(0)
  expect(await log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(
    2,
  )
})
