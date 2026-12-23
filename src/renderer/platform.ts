export const isMac = typeof window !== 'undefined' && window.rillo.platform() === 'darwin'

export function shortcutLabel(key: string) {
  if (isMac) return key
  return key
    .replace(/⇧\s*⌘\s*/g, 'Ctrl+Shift+')
    .replace(/⌘\s*/g, 'Ctrl+')
    .replaceAll('↩', 'Enter')
    .replaceAll('−', '-')
}
