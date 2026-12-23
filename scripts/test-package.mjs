import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const packaged =
  process.env.RILLO_TEST_APP ||
  resolve('release', process.platform === 'darwin' ? '.mac.noindex/Rillo.app' : 'Rillo')
execFileSync(
  process.execPath,
  [
    'node_modules/@playwright/test/cli.js',
    'test',
    // Every test owns a hidden reader and a temporary library. Balance
    // individual tests so one long tablet or canvas file can't idle a worker.
    ...(process.env.GITHUB_ACTIONS === 'true' ? ['--workers=3', '--fully-parallel'] : []),
    'distribution.spec.ts',
    'library-layout.spec.ts',
    'sync.spec.ts',
    'updates.spec.ts',
    'reference-folder.spec.ts',
    'full-access.spec.ts',
    'workspace.spec.ts',
    'quotes.spec.ts',
    'visuals.spec.ts',
    'reader-preferences.spec.ts',
    'note-pages.spec.ts',
    'canvas.spec.ts',
    'tablet.spec.ts',
    'equations.spec.ts',
    'epub.spec.ts',
    'illustrated.spec.ts',
  ],
  {
    env: { ...process.env, RILLO_TEST_APP: packaged },
    stdio: 'inherit',
  },
)
