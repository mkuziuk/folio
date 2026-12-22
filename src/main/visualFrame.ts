import { randomUUID } from 'node:crypto'
import { BrowserWindow, session } from 'electron'
import { chatFontRange, clamp, visualHeight, type VisualLayout } from '../shared/model'
import header from './visual.html?raw'
import { visualSource, type PreviewVisual } from './visuals'

// A document gets one navigation on a dedicated protocol, never the reader's
// origin, preload or resource handler. Neither the source nor a path goes in
// the URL. The timer also covers a chat closed before its frame mounts.
const documents = new Map<string, { html: string; timer: NodeJS.Timeout }>()
export const visualScheme = 'rillo-visual'

export function visualURL(source: string, layout: VisualLayout) {
  const html = visualSource(source)
  const url = visualScheme + '://frame/' + randomUUID()
  const size = clamp(layout.fontSize, chatFontRange.min, chatFontRange.max)
  const style = `<style>:root{color-scheme:${layout.dark ? 'dark' : 'light'};font-size:${size}px}</style>`
  const timer = setTimeout(() => documents.delete(url), 30000).unref()
  documents.set(url, { html: header + style + html, timer })
  return url
}

export function visualResource(request: Request) {
  const entry = documents.get(request.url)
  if (!entry || request.method !== 'GET') return new Response(null, { status: 404 })
  documents.delete(request.url)
  clearTimeout(entry.timer)
  return new Response(entry.html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors folio://app",
      'Connection-Allowlist': '()',
      'Permissions-Policy':
        'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), fullscreen=(), display-capture=(), payment=(), usb=()',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-DNS-Prefetch-Control': 'off',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

export function isVisualURL(url: string) {
  return documents.has(url)
}

function previewSession() {
  const isolated = session.fromPartition('rillo-visual-preview', { cache: false })
  if (!isolated.protocol.isProtocolHandled(visualScheme)) {
    isolated.protocol.handle(visualScheme, visualResource)
    isolated.setPermissionCheckHandler(() => false)
    isolated.setPermissionRequestHandler((_, __, cb) => cb(false))
    isolated.webRequest.onBeforeRequest(({ url, resourceType }, cb) =>
      cb({
        cancel: resourceType === 'mainFrame' ? !isVisualURL(url) : !/^(data:|blob:)/.test(url),
      }),
    )
  }
  return isolated
}

// Measure outside the generated script's world. A pair of animation frames
// lets the first render (including canvas drawing) reach the page.
const measureDocument = `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
  const root = document.documentElement
  resolve({
    height: Math.ceil(root.getBoundingClientRect().height),
    width: root.scrollWidth,
    viewport: innerHeight,
  })
})))`

// Check the same document the reader will see, in a disposable, unprivileged
// window. Never capture the reader window, even if the chat is closed.
export const previewVisual: PreviewVisual = async (html, layout, signal, screenshot) => {
  signal.throwIfAborted()
  const preview = new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    frame: false,
    width: layout.width,
    height: screenshot ? 1200 : 640,
    backgroundColor: layout.dark ? '#292927' : '#ffffff',
    webPreferences: {
      session: previewSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  const contents = preview.webContents
  contents.setAudioMuted(true)
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-frame-navigate', (event) => event.preventDefault())
  const warnings: string[] = []
  let failure: string | undefined
  contents.on('console-message', ({ level, message }) => {
    if (level === 'error') failure ??= message.slice(0, 300)
    if (level === 'warning' && warnings.length < 5) warnings.push(message.slice(0, 300))
  })
  const draw = async () => {
    await preview.loadURL(visualURL(html, layout))
    const measure = (): Promise<{ height: number; width: number; viewport: number }> =>
      contents.executeJavaScriptInIsolatedWorld(1001, [{ code: measureDocument }])
    const { height, width, viewport } = await measure()
    if (failure) throw new Error('Fix the visual before showing it. ' + failure)
    if (height <= 8) throw new Error('Empty visual. Use in-flow content with an intrinsic height.')
    if (width > layout.width + 1) warnings.push('Content overflows the chat width.')
    let image: string | undefined
    if (screenshot) {
      if (height > viewport) warnings.push('The preview shows the first ' + viewport + ' pixels.')
      const captured = Math.min(visualHeight(height), viewport)
      const snapshot = await contents.capturePage({
        x: 0,
        y: 0,
        width: layout.width,
        height: captured,
      })
      if (snapshot.isEmpty()) throw new Error('Could not capture the visual.')
      image = snapshot.resize({ width: layout.width }).toDataURL()
    }
    // A page that asks for 100vh plus its padding will keep growing as its
    // container fits it. Probe tall pages at a second viewport height.
    if (height >= viewport) {
      preview.setContentSize(layout.width, Math.floor(viewport / 2))
      const smaller = await measure()
      if (height - smaller.height >= viewport * 0.45)
        throw new Error(
          'Let the content set the page height. Remove viewport and percentage heights.',
        )
    }
    return { height: visualHeight(height), warnings, image }
  }
  // Closing a renderer in the middle of a script need not settle the
  // outstanding Chromium promise. Settle the tool call independently.
  const { promise, reject } = Promise.withResolvers<never>()
  const timer = setTimeout(
    () => reject(new Error('The visual took too long to draw. Simplify the HTML.')),
    8000,
  )
  const cancel = () => reject(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await Promise.race([draw(), promise])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    if (!preview.isDestroyed()) preview.destroy()
  }
}
