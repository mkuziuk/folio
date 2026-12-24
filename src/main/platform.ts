import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32, resolve } from 'node:path'
import { identify } from '../shared/model'

type Host = {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  home: string
  available: (path: string) => boolean
}

function executable(file: string) {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}

const system = (): Host => ({
  platform: process.platform,
  env: process.env,
  home: homedir(),
  available: executable,
})

// Desktop launches can have a much smaller PATH than interactive shells.
// Only use absolute search directories, never the working directory of a book.
function search(host: Host) {
  const { env, home, platform } = host
  const windows = platform === 'win32'
  const path = windows ? win32 : posix
  const inherited = (env.PATH ?? env.Path ?? '').split(path.delimiter)
  const dirs = [
    ...new Set(
      [
        path.join(home, '.local', 'bin'),
        ...(platform === 'darwin' ? ['/opt/homebrew/bin'] : []),
        ...(!windows ? ['/usr/local/bin'] : []),
        ...inherited.map((dir) => dir.replace(/^"(.+)"$/, '$1')),
        ...(windows
          ? [path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm')]
          : ['/usr/bin', '/bin']),
      ].filter((dir) => path.isAbsolute(dir)),
    ),
  ]
  return { path, dirs, windows }
}

export function codexCommand(host = system()) {
  const { env, home, platform, available } = host
  const { path, dirs, windows } = search(host)
  const command = (file: string, args: string[] = []) => {
    const all = new Set([path.dirname(file), ...dirs])
    // Windows environment variables are case insensitive. Passing both Path
    // and PATH to spawn can silently discard the one we just constructed.
    const childEnv = { ...env }
    if (windows) {
      for (const key of Object.keys(childEnv))
        if (key.toLowerCase() === 'path') delete childEnv[key]
    }
    childEnv.PATH = [...all].join(path.delimiter)
    return { file, args, env: childEnv }
  }
  // npm's Windows shim is a batch script. Invoke its JS entry point with
  // Node directly so paths with spaces and shell metacharacters stay literal.
  function nodeScript(file: string) {
    const node = [path.dirname(file), ...dirs]
      .map((dir) => path.join(dir, windows ? 'node.exe' : 'node'))
      .find(available)
    if (!node) throw new Error('Node.js is required for this installation of Codex CLI.')
    return command(node, [file])
  }
  const npmEntry = (dir: string) =>
    path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
  if (env.RILLO_CODEX) {
    const file = env.RILLO_CODEX
    if (path.isAbsolute(file)) {
      if (windows && /\.(cmd|bat|ps1)$/i.test(file)) {
        const js = npmEntry(path.dirname(file))
        if (available(js)) return nodeScript(js)
      } else if (available(file)) {
        return /\.[cm]?js$/i.test(file) ? nodeScript(file) : command(file)
      }
    }
    throw new Error('RILLO_CODEX does not point to a Codex executable.')
  }

  const codexHome =
    env.CODEX_HOME && path.isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : path.join(home, '.codex')
  const locations = [
    ...dirs,
    path.join(codexHome, 'packages', 'standalone', 'current', 'bin'),
    ...(platform === 'darwin' ? ['/Applications/Codex.app/Contents/Resources'] : []),
  ]
  for (const dir of locations) {
    const file = path.join(dir, windows ? 'codex.exe' : 'codex')
    if (available(file)) return command(file)
    if (windows && available(npmEntry(dir))) return nodeScript(npmEntry(dir))
  }
  throw new Error('Install Codex CLI, then sign in with “codex login” to use chat.')
}

export function calibreCommand(host = system()) {
  const { path, dirs, windows } = search(host)
  const { env } = host
  const locations = [
    ...dirs,
    ...(host.platform === 'darwin' ? ['/Applications/calibre.app/Contents/MacOS'] : []),
    ...(host.platform === 'linux' ? ['/opt/calibre'] : []),
    ...(windows
      ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
          .filter((d): d is string => !!d && path.isAbsolute(d))
          .map((d) => path.join(d, 'Calibre2'))
      : []),
  ]
  return locations
    .map((dir) => path.join(dir, windows ? 'ebook-convert.exe' : 'ebook-convert'))
    .find(host.available)
}

// The library path can contain markup. Keep it literal in both desktop dialogs.
export function linuxErrorCommand(text: string, available = executable) {
  if (available('/usr/bin/zenity'))
    return {
      file: '/usr/bin/zenity',
      args: ['--error', '--title=Rillo', '--ok-label=Quit', '--no-markup', '--text=' + text],
    }
  if (available('/usr/bin/kdialog')) {
    const plain = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    return {
      file: '/usr/bin/kdialog',
      args: ['--title', 'Rillo', '--error', '<qt>' + plain.replaceAll('\n', '<br>') + '</qt>'],
    }
  }
}

// Only accept document arguments here. Chromium also passes internal flags
// and helper paths to a second instance.
export function launchDocuments(args: string[], cwd: string) {
  return args
    .filter((arg) => arg && !arg.startsWith('-') && identify(arg))
    .map((arg) => resolve(cwd, arg))
}
