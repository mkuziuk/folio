import { mkdir, writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import { test, expect, type ReaderApp } from './app'

async function connect(reader: ReaderApp) {
  await reader.picker([reader.path('CU')])
  await reader.button('Add a reference').click()
  await reader.button('Connect folder…').click()
  await expect(reader.page.locator('.folder-consent')).toContainText('matching filenames')
  await reader.button('Choose folder…').click()
  await expect(reader.page.locator('.folder-ref')).toContainText('CU')
  await expect(reader.page.locator('.folder-ref')).toContainText('Read-only')
}

test('reads only selected course materials, attributes a PDF separately and forgets access on chat switch', async ({
  reader: r,
}) => {
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('A lecture on Brownian motion')
  pdf.addPage().drawText('Independent increments, with Gaussian distributions.')
  pdf.addPage().drawText('Unrequested chapter')
  await mkdir(r.path('CU', 'Стохастика'), { recursive: true })
  await writeFile(r.path('CU', 'Стохастика', 'Лекция.pdf'), await pdf.save())
  await writeFile(r.path('CU', 'Заметки.md'), '# Независимые приращения')
  await writeFile(r.path('CU', '.hidden.txt'), 'Private content')
  await r.pdf()
  await r.button('Ask Codex').click()
  await connect(r)
  await r.ask('Compare CU')
  await expect(r.page.locator('.folder-sources')).toContainText(
    'Стохастика/Лекция.pdf · PDF page 2',
  )
  await expect(r.button('Go to cited page 1')).toBeVisible()
  await expect(r.button('Go to cited page 2')).toHaveCount(0)
  const audit = await r.audit()
  expect(audit[0]).toMatchObject({
    methods: [
      'read_pages',
      'search_book',
      'book_contents',
      'view_page',
      'find_references',
      'read_reference',
      'search_reference',
      'view_reference',
      'html_preview',
      'html_render',
    ],
    environment: [],
    ephemeral: true,
    sandbox: 'read-only',
    policy: 'never',
  })
  expect(audit[1]).toMatchObject({ referenceFolder: 'CU' })
  expect(audit[2].text).toContain('Стохастика/Лекция.pdf')
  expect(audit[2].text).not.toContain('Заметки')
  expect(audit[3].text).toContain('Independent increments')
  expect(audit[4].text).toContain('Gaussian distributions')
  expect(audit[5]).toMatchObject({ success: true, hasImage: true })
  expect(JSON.stringify(audit)).not.toContain('Unrequested chapter')
  expect(JSON.stringify(audit)).not.toContain('Private content')
  expect(JSON.stringify(audit)).not.toContain(r.folder)
  await r.button('Book access').click()
  await r.page.getByRole('switch', { name: 'Search the open book' }).click()
  await r.page.keyboard.press('Escape')
  await r.ask('Read CU notes')
  await expect(r.page.locator('.folder-sources').last()).toContainText('Заметки.md · Section 1')
  const notes = await r.audit()
  expect(notes.at(-4).methods).toEqual([
    'find_references',
    'read_reference',
    'search_reference',
    'view_reference',
    'html_preview',
    'html_render',
  ])
  expect(notes.at(-1).text).toContain('Независимые приращения')
  await r.button('New chat').click()
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
  await r.ask('Check CU')
  const after = await r.audit()
  expect(after.at(-3).methods).toEqual(['html_preview', 'html_render'])
  expect(after.at(-2).referenceFolder).toBeUndefined()
  expect(after.at(-2).earlierConversation).toEqual([])
  expect(after.at(-1).success).toBe(false)
  await r.button('Chat history').click()
  await r.page.locator('.history-entry button.grow').filter({ hasText: 'Compare CU' }).click()
  await expect(r.page.locator('.folder-sources')).toHaveCount(2)
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
})

test('disconnecting the folder stops the active turn and subsequent tool requests', async ({
  reader: r,
}) => {
  await mkdir(r.path('CU'))
  await writeFile(r.path('CU', 'Стохастика.txt'), 'Local course')
  await r.pdf()
  await r.button('Ask Codex').click()
  await r.ask('Check CU')
  expect((await r.audit()).at(-1).success).toBe(false)
  await connect(r)
  await r.ask('Hold reply')
  await r.button('Disconnect folder').click()
  await expect(r.page.locator('.chat-problem')).toContainText('Reply stopped')
  await expect(r.page.locator('.folder-ref')).toHaveCount(0)
  await r.ask('Check CU')
  const events = await r.audit()
  expect(events.at(-3).methods).not.toContain('find_references')
  expect(events.at(-1).success).toBe(false)
})
