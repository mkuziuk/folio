import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import {
  calibreCommand,
  codexCommand,
  launchDocuments,
  linuxErrorCommand,
} from '../src/main/platform'

function windows(files: string[], env: NodeJS.ProcessEnv = {}) {
  return {
    platform: 'win32' as const,
    home: 'C:/Users/Book Reader',
    env: {
      Path: '"C:/Program Files/nodejs";.;tools;C:/Windows',
      ProgramFiles: 'C:/Program Files',
      ...env,
    },
    available: (path: string) => files.includes(path.replaceAll('\\', '/')),
  }
}

describe('desktop launch', () => {
  it('passes library errors as literal text to an installed Linux desktop dialog', () => {
    const text = 'Check access\n/home/A & B/<book>/Rillo Reader'
    const gnome = linuxErrorCommand(text, () => true)
    expect(gnome?.file).toBe('/usr/bin/zenity')
    expect(gnome?.args).toContain('--no-markup')
    expect(gnome?.args).toContain('--text=' + text)
    const kde = linuxErrorCommand(text, (file) => file === '/usr/bin/kdialog')
    expect(kde?.file).toBe('/usr/bin/kdialog')
    expect(kde?.args.at(-1)).toBe(
      '<qt>Check access<br>/home/A &amp; B/&lt;book&gt;/Rillo Reader</qt>',
    )
    expect(linuxErrorCommand(text, () => false)).toBeUndefined()
  })

  it('finds a standalone Windows CLI even when the desktop has a minimal PATH', () => {
    const file = 'C:/Users/Book Reader/.local/bin/codex.exe'
    const result = codexCommand(windows([file]))
    expect(result.file).toBe(file.replaceAll('/', '\\'))
    expect(result.args).toEqual([])
    expect(result.env.Path).toBeUndefined()
    expect(result.env.PATH?.split(';')).not.toContain('.')
  })

  it('passes the npm shim entry point to node without using cmd.exe', () => {
    const file = 'C:/Users/Book Reader/AppData/Roaming/npm/node_modules/@openai/codex/bin/codex.js'
    const node = 'C:/Program Files/nodejs/node.exe'
    const result = codexCommand(windows([file, node]))
    expect(result.file).toBe(node.replaceAll('/', '\\'))
    expect(result.args).toEqual([file.replaceAll('/', '\\')])
  })

  it('honors an explicit CLI path, refuses relative overrides and locates calibre', () => {
    const file = 'D:/Apps/CLI & Tools/reader.exe'
    const cli = codexCommand(windows([file], { RILLO_CODEX: file }))
    expect(cli.file).toBe(file)
    expect(() => codexCommand(windows(['fake.exe'], { RILLO_CODEX: 'fake.exe' }))).toThrow(
      'RILLO_CODEX',
    )
    const convert = 'C:/Program Files/Calibre2/ebook-convert.exe'
    expect(calibreCommand(windows([convert]))).toBe(convert.replaceAll('/', '\\'))
  })

  it('finds a custom standalone Linux installation and preserves the environment', () => {
    const result = codexCommand({
      platform: 'linux',
      home: '/home/reader',
      env: {
        PATH: '/usr/local/bin:/usr/bin',
        CODEX_HOME: '/home/reader/custom',
        LANG: 'en_US.UTF-8',
      },
      available: (file) => file === '/home/reader/custom/packages/standalone/current/bin/codex',
    })
    expect(result.file).toBe('/home/reader/custom/packages/standalone/current/bin/codex')
    expect(result.env.LANG).toBe('en_US.UTF-8')
    expect(result.env.PATH).toContain('/usr/bin')
  })

  it('resolves book arguments against the launching directory and excludes flags', () => {
    const cwd = resolve('my shelf')
    const book = resolve('a book.epub')
    expect(
      launchDocuments(['--', '--log-file=a.log', 'An essay.MD', book, 'unknown.bin'], cwd),
    ).toEqual([resolve(cwd, 'An essay.MD'), book])
  })
})
