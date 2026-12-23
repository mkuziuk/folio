import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const packaged =
  process.env.RILLO_TEST_APP ||
  resolve('release', process.platform === 'darwin' ? '.mac.noindex/Rillo.app' : 'Rillo')
// In the release rehearsal, a third Electron process helped only on Linux Arm.
const workers = process.platform === 'linux' && process.arch === 'arm64' ? 3 : 2
execFileSync(
  process.execPath,
  [
    'node_modules/@playwright/test/cli.js',
    'test',
    // Each test owns a hidden reader and library, so workers can share long files.
    ...(process.env.GITHUB_ACTIONS === 'true' ? [`--workers=${workers}`, '--fully-parallel'] : []),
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
