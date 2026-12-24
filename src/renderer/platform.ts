export const isMac = typeof window !== 'undefined' && window.rillo.platform() === 'darwin'

// Ctrl+N and Ctrl+Shift+N already add a note and a folder outside macOS.
export const newChatShortcut = isMac
  ? { label: '⌃N', keys: 'Control+N', key: 'N', shift: false }
  : { label: 'Ctrl+Shift+J', keys: 'Control+Shift+J', key: 'J', shift: true }

export function isNewChatShortcut(e: KeyboardEvent) {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey !== newChatShortcut.shift || e.isComposing)
    return false
  const key = e.key.length === 1 && e.key.charCodeAt(0) > 127 ? e.code.slice(3) : e.key
  return key.toUpperCase() === newChatShortcut.key
}

export function shortcutLabel(key: string) {
  if (isMac) return key
  return key
    .replace(/⇧\s*⌘\s*/g, 'Ctrl+Shift+')
    .replace(/⌘\s*/g, 'Ctrl+')
    .replaceAll('↩', 'Enter')
    .replaceAll('−', '-')
}
