import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isRehearsal } from './release-candidate.mjs'
import { prepareMac, withMacRunner } from './release-mac-vm.mjs'

const repo = 'mkuziuk/rillo'
const repoId = 1500944744
const ownerId = 33465753
const macName = 'Build and test macOS arm64'

// Use the dispatch response ID. Never select a release by recency or branch alone.
function api(path, method = 'GET', body) {
  const args = [
    'api',
    '--hostname',
    'github.com',
    '--method',
    method,
    '-H',
    'X-GitHub-Api-Version: 2026-03-10',
    'repos/' + repo + '/' + path,
  ]
  if (body) args.push('--input', '-')
  let result
  for (let attempt = 0; attempt < 3; attempt++) {
    result = spawnSync('gh', args, {
      input: JSON.stringify(body),
      encoding: 'utf8',
      timeout: 30000,
      env: { ...process.env, GH_DEBUG: '' },
    })
    if (
      method !== 'GET' ||
      result.status === 0 ||
      !/timeout|reset|HTTP 5\d\d|EOF/i.test(result.stderr)
    )
      break
  }
  // The registration response contains one-use credentials. Never print it.
  if (result.status !== 0)
    throw new Error(
      method + ' ' + path + ' failed: ' + (result.error?.message || result.stderr.trim()),
    )
  try {
    return result.stdout.trim() ? JSON.parse(result.stdout) : null
  } catch {
    throw new Error('Malformed response from ' + path)
  }
}

function runnerDownload(request) {
  const download = request('actions/runners/downloads').find(
    (d) => d.os === 'osx' && d.architecture === 'arm64',
  )
  assert(download, 'No Apple silicon runner is available')
  return download
}

function unassigned(job, status = 'queued') {
  return (
    job?.name === macName &&
    job.status === status &&
    (job.runner_id === 0 || job.runner_id === null) &&
    !job.runner_name &&
    Array.isArray(job.steps) &&
    job.steps.length === 0
  )
}

function validateRun(run, id, branch, sha, title) {
  assert(
    isRehearsal(run, sha, repoId) &&
      run.id === id &&
      run.head_branch === branch &&
      run.display_title === title &&
      run.actor?.id === ownerId &&
      run.run_attempt === 1,
    'The release run changed. Leaving it alone.',
  )
}

// The guest installs this hook before the listener connects. Only the exact
// release job may reach the checkout step, even if a different job asks for it.
export function jobCheck(id, sha) {
  assert(Number.isSafeInteger(id) && id > 0 && /^[a-f0-9]{40}$/.test(sha))
  return `[[ "$GITHUB_REPOSITORY_ID" == ${repoId} && "$GITHUB_ACTOR_ID" == ${ownerId} ]] || exit 1
[[ "$GITHUB_RUN_ID" == ${id} && "$GITHUB_RUN_ATTEMPT" == 1 && "$GITHUB_SHA" == ${sha} ]] || exit 1
[[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REF_TYPE" == branch ]] || exit 1
[[ "$GITHUB_WORKFLOW_REF" == "${repo}/.github/workflows/release.yml@$GITHUB_REF" && "$GITHUB_JOB" == package ]] || exit 1`
}

export async function rehearse({
  branch,
  sha,
  waitSeconds,
  request = api,
  vm = withMacRunner,
  signal,
  delay = (ms) => pause(ms, null, { signal }),
}) {
  assert(branch && /^[a-f0-9]{40}$/.test(sha), 'Run from a pushed release branch')
  assert(
    Number.isInteger(waitSeconds) && waitSeconds >= 0 && waitSeconds <= 840,
    'Set RILLO_MAC_WAIT_SECONDS to 0–840',
  )
  const checkHead = () => {
    signal?.throwIfAborted()
    const ref = request('git/ref/heads/' + encodeURIComponent(branch))
    assert.equal(ref.object.sha, sha, 'Push this exact commit before rehearsing')
  }
  const dispatch = (targets, peer) => {
    const inputs = { targets }
    if (peer) inputs.windows_linux_run = String(peer)
    const result = request('actions/workflows/release.yml/dispatches', 'POST', {
      ref: branch,
      inputs,
    })
    const id = result.workflow_run_id
    assert(Number.isSafeInteger(id) && id > 0)
    console.log(targets, result.html_url)
    return id
  }
  const run = (id) => request('actions/runs/' + id)
  const mac = (id) => {
    const { jobs } = request('actions/runs/' + id + '/attempts/1/jobs')
    const builds = jobs.filter((job) => job.name.startsWith('Build and test '))
    assert(builds.length <= 1, 'Expected a separate Mac run')
    return builds.find((job) => job.name === macName)
  }
  const cancel = (id) => request('actions/runs/' + id + '/cancel', 'POST')

  checkHead()
  const peer = dispatch('windows-linux')
  const hosted = dispatch('mac', peer)
  const until = Date.now() + 16 * 60 * 1000
  for (;;) {
    const state = run(hosted)
    validateRun(state, hosted, branch, sha, 'Release with hosted Mac')
    if (state.status === 'completed') return hosted
    const job = mac(hosted)
    if (job && !unassigned(job)) return hosted
    if (job && Date.now() - Date.parse(job.created_at) >= waitSeconds * 1000) break
    if (Date.now() > until) return hosted
    await delay(8000)
  }

  // VM setup can take time. Recheck the branch, both runs and the actual job
  // immediately before switching. Never cancel a job which has started a step.
  const queued = () => {
    checkHead()
    const other = run(peer)
    validateRun(other, peer, branch, sha, 'Release Windows and Linux')
    if (other.status === 'completed' && other.conclusion !== 'success') return false
    const state = run(hosted)
    validateRun(state, hosted, branch, sha, 'Release with hosted Mac')
    return state.status !== 'completed' && unassigned(mac(hosted))
  }
  if (!queued()) return hosted
  console.log('The hosted Mac is still queued. Preparing the local fallback.')
  return vm(
    runnerDownload(request),
    async (connect) => {
      if (!queued()) return hosted
      const local = dispatch('local-mac', peer)
      const label = 'rillo-mac-' + local + '-1'
      let registration
      let switched = false
      try {
        const deadline = Date.now() + 120000
        for (;;) {
          const state = run(local)
          validateRun(state, local, branch, sha, 'Release with local Mac')
          assert(state.status !== 'completed' && Date.now() < deadline, 'Local job did not queue')
          const job = mac(local)
          if (job && unassigned(job)) {
            assert.deepEqual(job.labels, [label])
            break
          }
          await delay(4000)
        }
        if (!queued()) return hosted
        registration = request('actions/runners/generate-jitconfig', 'POST', {
          name: label,
          runner_group_id: 1,
          labels: [label],
        })
        assert.equal(registration.runner.name, label)
        assert(registration.encoded_jit_config)
        if (!queued()) return hosted
        // Hold the local job before checkout until GitHub confirms the hosted
        // Mac never ran. A busy runner or failed test cannot trigger a fallback.
        console.log('Connecting the one-job Mac runner for', local)
        const proceed = await connect({
          label,
          check: jobCheck(local, sha),
          config: registration.encoded_jit_config,
        })
        let claimed = mac(local)
        for (let i = 0; i < 10 && unassigned(claimed); i++) {
          await delay(1500)
          claimed = mac(local)
        }
        assert(
          claimed?.status === 'in_progress' &&
            claimed.runner_id === registration.runner.id &&
            claimed.runner_name === label,
          'GitHub did not confirm the expected local runner',
        )
        if (!queued()) return hosted
        signal?.throwIfAborted()
        cancel(hosted)
        for (let i = 0; i < 30 && run(hosted).status !== 'completed'; i++) await delay(2000)
        const final = run(hosted)
        validateRun(final, hosted, branch, sha, 'Release with hosted Mac')
        const job = mac(hosted)
        assert(
          final.conclusion === 'cancelled' &&
            unassigned(job, 'completed') &&
            job.conclusion === 'cancelled',
          'The hosted Mac was assigned during cancellation. Review the run before retrying.',
        )
        console.log('Running the Mac package and installer tests locally')
        await proceed()
        switched = true
        return local
      } finally {
        try {
          if (!switched && run(local).status !== 'completed') cancel(local)
        } finally {
          if (registration) {
            const id = registration.runner.id
            const remote = request('actions/runners?name=' + label).runners
            if (remote.some((r) => r.id === id && r.name === label))
              request('actions/runners/' + id, 'DELETE')
          }
        }
      }
    },
    signal,
  )
}

async function main() {
  if (process.argv[2] === '--prepare-mac') {
    prepareMac(runnerDownload(api))
    console.log('The build image and runner are cached. No workflow was started.')
    return
  }
  assert(process.argv.length === 2, 'Usage: npm run release:rehearse [-- --prepare-mac]')
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const stop = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => stop.abort())
  const id = await rehearse({
    signal: stop.signal,
    branch: git('branch', '--show-current'),
    sha: git('rev-parse', 'HEAD'),
    waitSeconds: Number(process.env.RILLO_MAC_WAIT_SECONDS || 120),
  })
  console.log('Waiting for https://github.com/' + repo + '/actions/runs/' + id)
  for (;;) {
    const run = api('actions/runs/' + id)
    if (run.status === 'completed') {
      assert.equal(
        run.conclusion,
        'success',
        'Rehearsal ' + run.conclusion + '. Review the workflow before tagging.',
      )
      console.log('All five targets passed. The nine downloads are ready for a matching tag.')
      return
    }
    await pause(15000, null, { signal: stop.signal })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
