import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const packaged =
  process.env.RILLO_TEST_APP ||
  resolve('release', process.platform === 'darwin' ? '.mac.noindex/Rillo.app' : 'Rillo')
const resources = resolve(
  packaged,
  process.platform === 'darwin' ? 'Contents/Resources' : 'resources',
)
const notices = readFileSync(resolve(resources, 'Notices.txt'), 'utf8')
assert(notices.includes(readFileSync('LICENSE', 'utf8').trim()), 'Missing Rillo license')
// Concurrent hidden readers can lose canvas contents on the disposable Mac's
// virtual GPU. Keep normal rendering and run one reader at a time there.
const localMac = process.platform === 'darwin' && process.env.RILLO_RELEASE_VM
const workers = localMac ? 1 : process.platform === 'linux' && process.arch === 'arm64' ? 3 : 2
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
    'new-chat.spec.ts',
    'quotes.spec.ts',
    'visuals.spec.ts',
    'reader-preferences.spec.ts',
    'reading-footer.spec.ts',
    'page-preview.spec.ts',
    'pdf-margins.spec.ts',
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
