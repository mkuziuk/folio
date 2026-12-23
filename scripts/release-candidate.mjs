import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Only a full, successful rehearsal writes Verified-checksums. Pin the five
// original uploads and that manifest by ID, even across a failed-job rerun.
const required = [
  'Rillo-macOS-arm64',
  'Rillo-Windows-x64',
  'Rillo-Windows-arm64',
  'Rillo-Linux-x64',
  'Rillo-Linux-arm64',
  'Verified-checksums',
]

export function sources(git) {
  const [head, , merged, extra] = git('rev-list', '--parents', '-1', 'HEAD').split(' ')
  const commits = [head]
  // A normal PR merge changes the commit ID. Accept its second parent
  // only when the entire tree (including workflows and tests) is identical.
  if (merged && !extra && git('rev-parse', 'HEAD^{tree}') === git('rev-parse', merged + '^{tree}'))
    commits.push(merged)
  return commits
}

export async function findRehearsal(commits, repositoryId, get) {
  for (const sha of commits) {
    const { workflow_runs: runs } = await get(
      'actions/workflows/release.yml/runs?event=workflow_dispatch&status=success&head_sha=' + sha,
    )
    for (const run of runs) {
      if (
        run.path !== '.github/workflows/release.yml' ||
        run.event !== 'workflow_dispatch' ||
        run.status !== 'completed' ||
        run.conclusion !== 'success' ||
        run.repository?.id !== repositoryId ||
        run.head_repository?.id !== repositoryId ||
        run.head_sha !== sha ||
        !Number.isSafeInteger(run.id)
      )
        continue
      const { artifacts } = await get('actions/runs/' + run.id + '/artifacts')
      const files = artifacts.filter((a) => required.includes(a.name))
      if (
        files.length === required.length &&
        new Set(files.map((a) => a.name)).size === required.length &&
        files.every(
          (a) =>
            a.workflow_run?.id === run.id &&
            a.workflow_run.head_sha === sha &&
            a.expired === false &&
            a.size_in_bytes > 0 &&
            Number.isSafeInteger(a.id) &&
            /^sha256:[a-f0-9]{64}$/.test(a.digest),
        )
      )
        return { id: run.id, sha, artifacts: files.map((a) => a.id).join(',') }
    }
  }
}

async function plan() {
  const env = process.env
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const commits = sources(git)
  assert.equal(commits[0], env.GITHUB_SHA)
  if (env.GITHUB_REF_TYPE === 'tag') {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    assert.equal(env.GITHUB_REF_NAME, 'v' + version)
  }
  const verifyOnly = env.VERIFY_REHEARSAL === 'true'
  if (env.GITHUB_EVENT_NAME !== 'push' && !verifyOnly) return

  const get = async (path) => {
    const url = env.GITHUB_API_URL + '/repos/' + env.GITHUB_REPOSITORY + '/' + path
    const response = await fetch(url, {
      headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error('Artifact lookup returned HTTP ' + response.status)
    return response.json()
  }
  let match
  try {
    match = await findRehearsal(commits, Number(env.GITHUB_REPOSITORY_ID), get)
  } catch (error) {
    if (verifyOnly) throw error
    console.warn('::warning::Could not check rehearsals. Building from source.', error.message)
  }
  if (!match) {
    if (verifyOnly) throw new Error('No complete, matching release rehearsal is available.')
    console.log('No verified rehearsal available. Running all native builds.')
    return
  }
  const url = env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY + '/actions/runs/' + match.id
  console.log('Reusing the tested packages from', url, match.sha)
  appendFileSync(env.GITHUB_OUTPUT, `run=${match.id}\nartifacts=${match.artifacts}\n`)
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `Rechecking [rehearsal ${match.id}](${url}) at ${match.sha}.\n`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await plan()
