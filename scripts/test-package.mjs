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
    // Each packaged test runs offscreen with its own temporary user data.
    ...(process.env.GITHUB_ACTIONS === 'true' ? ['--workers=2'] : []),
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
