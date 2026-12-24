import { test, expect } from './app'

test.describe('A new library', () => {
  test.use({ starterBooks: false })

  test('starts empty and adds starter books only on request', async ({ reader: r }) => {
    expect(await r.shelf()).toMatchObject({ books: [], folders: [] })
    await expect(r.page.locator('.shelf-empty .rillo-art')).toBeVisible()
    await r.button('Settings').click()
    await r.button('Add').click()
    await expect(r.page.locator('.book-card')).toHaveCount(10)
    await r.restart()
    await expect(r.page.locator('.book-card')).toHaveCount(10)
  })
})

test('Rest blinks once in an empty shelf and chat, and stays still with reduced motion', async ({
  reader: r,
}) => {
  const p = r.page
  const rest = async (selector: string) => {
    const logo = p.locator(selector + ' .rillo-art')
    await expect(logo).toBeVisible()
    await expect(logo.locator('img')).toHaveJSProperty('naturalWidth', 256)
    const style = () =>
      logo.evaluate((node) => {
        const eye = getComputedStyle(node, '::after')
        return {
          animation: eye.animationName,
          count: eye.animationIterationCount,
          content: eye.content,
        }
      })
    expect(await style()).toMatchObject({ animation: 'rillo-peek', count: '1' })
    await logo.evaluate(async (node) => {
      const animations = node.getAnimations({ subtree: true })
      await Promise.all(animations.map((a) => a.finished))
    })
    expect(await logo.evaluate((n) => n.getAnimations({ subtree: true }))).toEqual([])
    await p.emulateMedia({ reducedMotion: 'reduce' })
    expect(await style()).toMatchObject({ animation: 'none', content: 'none' })
    return logo.locator('img').getAttribute('src')
  }
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(p.getByRole('heading', { name: 'Rillo' })).toBeVisible()
  await r.button('Reading').click()
  const art = await rest('.shelf-empty')
  await r.button('See all books').click()
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  expect(await rest('.chat-welcome')).toBe(art)
})

test('Rest follows dark surfaces without moving the layout or replacing the illustration', async ({
  reader: r,
}) => {
  const page = r.page
  const mark = page.locator('.brand .rillo')
  const original = await mark.locator('img').getAttribute('src')
  const masked = async (container: string, dark: boolean) => {
    const img = page.locator(container + ' .rillo img')
    await expect(img).toBeVisible()
    await expect(img).toHaveAttribute('src', original!)
    await expect
      .poll(() => img.evaluate((el) => getComputedStyle(el).maskImage !== 'none'))
      .toBe(dark)
  }
  await r.button('Reading').click()
  const bounds = await mark.boundingBox()
  await masked('.brand', false)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await r.button('Settings').click()
  await r.button('System').click()
  await r.button('Close').click()
  await masked('.brand', true)
  await masked('.shelf-empty', true)
  expect(await mark.boundingBox()).toEqual(bounds)
  await page.emulateMedia({ colorScheme: 'light' })
  await masked('.shelf-empty', false)
  await r.button('All books').click()
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await masked('.chat-welcome', false)
  for (const paper of ['Night', 'Dusk', 'Paper']) {
    await r.button('Reading settings').click()
    await r.button(paper).click()
    await page.keyboard.press('Escape')
    await masked('.chat-welcome', false)
    await page.emulateMedia({ colorScheme: 'dark' })
    await masked('.chat-welcome', true)
    await page.emulateMedia({ colorScheme: 'light' })
    await masked('.chat-welcome', false)
  }
})

test('changing the sort order keeps every row in place in both views', async ({ reader: r }) => {
  const p = r.page
  const slots = () =>
    p.locator('.book-card').evaluateAll((cards) =>
      cards.map((card) => {
        const { x, y, width, height } = card.getBoundingClientRect()
        return [x, y, width, height]
      }),
    )
  const sort = r.button('Sort books')
  for (const width of [1240, 760]) {
    await r.size(width, 600)
    for (const view of ['Grid', 'List']) {
      await r.button('View options').click()
      await r.menu(view).click()
      const original = await slots()
      expect(original).toHaveLength(10)
      for (const criterion of [
        'Recently opened',
        'Date added',
        'Title',
        'Author',
        'Progress',
        'Manual order',
      ]) {
        await sort.click()
        await r.menu(criterion).click()
        await expect(sort).toHaveAttribute('aria-description', criterion)
        expect(await slots()).toEqual(original)
        if (criterion === 'Title')
          await expect(p.locator('.book-title').first()).toHaveText(
            'Alice’s Adventures in Wonderland',
          )
      }
    }
    await sort.click()
    await r.menu('Not in a folder').click()
    await expect(r.button('Clear filter, Not in a folder')).toBeInViewport({ ratio: 1 })
    await expect(r.button('Add books').first()).toBeInViewport({ ratio: 1 })
    await r.button('Clear filter, Not in a folder').click()
    await expect(r.button('All books')).toHaveAttribute('aria-pressed', 'true')
  }
})

test('reorders folders vertically regardless of where the pointer lands horizontally', async ({
  reader: r,
}) => {
  const rows = r.page.locator('.folder-tab .tab')
  await r.drag(r.button('Adventure'), r.button('Novels'), 0.9, 0.2)
  await expect(rows.first()).toHaveText('Adventure')
  await r.drag(r.button('Adventure'), r.button('Nonfiction'), 0.1, 0.8)
  await expect(rows.last()).toHaveText('Adventure')
})
