import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const mac = { name: 'macOS', os: 'macos-15', arch: 'arm64' }
const rest = [
  { name: 'Windows', os: 'windows-2025', arch: 'x64' },
  { name: 'Windows', os: 'windows-11-arm', arch: 'arm64' },
  { name: 'Linux', os: 'ubuntu-24.04', arch: 'x64' },
  { name: 'Linux', os: 'ubuntu-24.04-arm', arch: 'arm64' },
]
const all = [mac, ...rest]
const upload = ({ name, arch }) => 'Rillo-' + name + '-' + arch
const manifest = 'Verified-checksums'

export function targets(env) {
  const mode = env.TARGETS || 'all'
  const peer = env.WINDOWS_LINUX_RUN || ''
  const split = mode === 'mac' || mode === 'local-mac'
  assert(split || mode === 'all' || mode === 'windows-linux')
  if (mode !== 'all') {
    assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch')
    assert.equal(env.GITHUB_REF_TYPE, 'branch')
    assert.notEqual(env.VERIFY_REHEARSAL, 'true')
  }
  if (split) {
    assert.match(peer, /^[1-9]\d*$/)
    assert(Number.isSafeInteger(Number(peer)) && peer !== env.GITHUB_RUN_ID)
  } else assert.equal(peer, '')
  if (mode === 'local-mac') {
    assert.match(env.GITHUB_ACTOR_ID, /^[1-9]\d*$/)
    assert.equal(env.GITHUB_ACTOR_ID, env.GITHUB_REPOSITORY_OWNER_ID)
    assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/)
    assert.equal(env.GITHUB_RUN_ATTEMPT, '1')
    // Only the disposable runner registered for this run and attempt can pick this up.
    const os = 'rillo-mac-' + env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT
    return [{ ...mac, os }]
  }
  if (mode === 'windows-linux') return rest
  return split ? [mac] : all
}

export function sources(git) {
  const [head, , merged, extra] = git('rev-list', '--parents', '-1', 'HEAD').split(' ')
  const commits = [head]
  // A normal PR merge changes the commit ID. Accept its second parent
  // only when the entire tree (including workflows and tests) is identical.
  if (merged && !extra && git('rev-parse', 'HEAD^{tree}') === git('rev-parse', merged + '^{tree}'))
    commits.push(merged)
  return commits
}

export function isRehearsal(run, sha, repositoryId, workflow = 'release') {
  return (
    run.path === '.github/workflows/' + workflow + '.yml' &&
    run.event === 'workflow_dispatch' &&
    run.repository?.id === repositoryId &&
    run.head_repository?.id === repositoryId &&
    run.head_sha === sha &&
    Number.isSafeInteger(run.id) &&
    run.id > 0
  )
}

// Select one complete set by immutable ID, even across a failed-job rerun.
function pin(artifacts, required, run) {
  const files = artifacts.filter((a) => required.includes(a.name))
  if (
    files.length === required.length &&
    new Set(files.map((a) => a.name)).size === required.length &&
    new Set(files.map((a) => a.id)).size === required.length &&
    files.every(
      (a) =>
        a.workflow_run?.id === run.id &&
        a.workflow_run.head_sha === run.head_sha &&
        a.expired === false &&
        a.size_in_bytes > 0 &&
        Number.isSafeInteger(a.id) &&
        a.id > 0 &&
        /^sha256:[a-f0-9]{64}$/.test(a.digest),
    )
  )
    return files.map((a) => a.id).join(',')
}

export async function windowsLinux(id, sha, repositoryId, get, wait = false) {
  const path = 'actions/runs/' + id
  const deadline = Date.now() + 32 * 60 * 1000
  for (;;) {
    const run = await get(path)
    if (
      run.id !== id ||
      !isRehearsal(run, sha, repositoryId) ||
      run.display_title !== 'Release Windows and Linux'
    )
      return
    if (run.status === 'completed') {
      if (run.conclusion !== 'success') return
      const { artifacts } = await get(path + '/artifacts')
      return pin(artifacts, rest.map(upload), run)
    }
    if (!wait || Date.now() >= deadline) return
    console.log('Waiting for Windows and Linux run', id)
    await pause(15000)
  }
}

export async function findRehearsal(commits, repositoryId, get) {
  for (const sha of commits) {
    const { workflow_runs: runs } = await get(
      'actions/workflows/release.yml/runs?event=workflow_dispatch&status=success&head_sha=' + sha,
    )
    for (const run of runs) {
      if (
        !isRehearsal(run, sha, repositoryId) ||
        run.status !== 'completed' ||
        run.conclusion !== 'success' ||
        run.display_title === 'Release Windows and Linux'
      )
        continue
      const { artifacts } = await get('actions/runs/' + run.id + '/artifacts')
      const sums = artifacts.filter((a) => a.name.startsWith(manifest))
      if (sums.length !== 1) continue
      // Only a successful assembly creates this manifest. On a split rehearsal
      // its name also binds the four original Windows/Linux uploads to this Mac.
      const name = sums[0].name
      if (name === manifest) {
        const ids = pin(artifacts, [...all.map(upload), manifest], run)
        if (ids) return { id: run.id, sha, artifacts: ids }
      } else {
        const peer = Number(/^Verified-checksums-([1-9]\d*)$/.exec(name)?.[1])
        const ids = pin(artifacts, [upload(mac), name], run)
        if (!ids || !Number.isSafeInteger(peer) || peer === run.id) continue
        const peerArtifacts = await windowsLinux(peer, sha, repositoryId, get)
        if (peerArtifacts) return { id: run.id, sha, artifacts: ids, peer, peerArtifacts }
      }
    }
  }
}

async function plan() {
  const env = process.env
  const output = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n')
  const repositoryId = Number(env.GITHUB_REPOSITORY_ID)
  const get = async (path) => {
    const url = env.GITHUB_API_URL + '/repos/' + env.GITHUB_REPOSITORY + '/' + path
    const response = await fetch(url, {
      headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN },
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error('Artifact lookup returned HTTP ' + response.status)
    return response.json()
  }
  if (process.argv[2] === '--wait-for-windows-linux') {
    const ids = await windowsLinux(
      Number(env.WINDOWS_LINUX_RUN),
      env.GITHUB_SHA,
      repositoryId,
      get,
      true,
    )
    assert(ids, 'Missing or unsuccessful Windows and Linux rehearsal for this commit.')
    output('artifacts', ids)
    return
  }
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const commits = sources(git)
  assert.equal(commits[0], env.GITHUB_SHA)
  if (env.GITHUB_REF_TYPE === 'tag') {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
    assert.equal(env.GITHUB_REF_NAME, 'v' + version)
  }
  output('matrix', JSON.stringify({ include: targets(env) }))
  if (env.WINDOWS_LINUX_RUN) output('peer', env.WINDOWS_LINUX_RUN)
  const verifyOnly = env.VERIFY_REHEARSAL === 'true'
  if (env.GITHUB_EVENT_NAME !== 'push' && !verifyOnly) return

  let match
  try {
    match = await findRehearsal(commits, repositoryId, get)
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
  output('run', match.id)
  output('artifacts', match.artifacts)
  if (match.peer) {
    output('peer', match.peer)
    output('peer_artifacts', match.peerArtifacts)
  }
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    `Rechecking [rehearsal ${match.id}](${url}) at ${match.sha}.\n`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await plan()
