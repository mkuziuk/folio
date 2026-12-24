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

test('keeps an unsent draft if the new chat shortcut cannot load chat history', async ({
  reader: r,
}) => {
  const field = r.label('Question for Codex')
  await r.open('The Great Gatsby')
  await r.button('Ask Codex').click()
  await field.fill('Where does the green light appear?')
  await r.button('Close chat').click()
  await r.button('Back to library').click()
  await r.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('rillo:chats')
    ipcMain.handleOnce('rillo:chats', () => {
      ipcMain.handle('rillo:chats', () => [])
      throw new Error('History unavailable')
    })
  })
  await r.open('The Great Gatsby')
  await r.page.keyboard.press(newChatKeys)
  await expect(r.page.locator('.toast')).toContainText('History unavailable')
  await expect(field).not.toBeEditable()
  await expect(r.button('New chat')).toBeDisabled()
  await r.button('Try again').click()
  await expect(field).toHaveValue('Where does the green light appear?')
  await r.restart()
  await r.open('The Great Gatsby')
  await expect(r.label('Question for Codex')).toHaveValue('Where does the green light appear?')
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
