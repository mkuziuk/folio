import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isRehearsal, windowsLinux } from './release-candidate.mjs'
import { prepareMac, withMacRunner } from './release-mac-vm.mjs'

const repo = 'mkuziuk/rillo'
const repoId = 1500944744
const ownerId = 33465753
const packages = {
  workflow: 'release',
  title: 'Release',
  job: 'package',
  macName: 'Build and test macOS arm64',
}
const upgrades = {
  workflow: 'checks',
  title: 'Upgrade',
  job: 'mac-upgrades',
  macName: 'Update the installed reader on macOS (arm64, previous-to-checkout)',
}

const transient = (error) =>
  /timeout|timed ?out|reset|HTTP 5\d\d|EOF/i.test(error?.message ?? error)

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
    // A lost response to a dispatch or registration must not create a duplicate.
    if (method !== 'GET' || result.status === 0 || !transient(result.error ?? result.stderr)) break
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

async function removeRunner(request, label, id, wait) {
  // Cancellation is asynchronous. Keep the VM connected until the listener
  // acknowledges it. GitHub refuses to remove a busy runner, even when offline.
  const deadline = Date.now() + 7 * 60 * 1000
  for (;;) {
    try {
      const { runners } = request('actions/runners?name=' + label)
      const runner = runners.find((r) => r.id === id && r.name === label)
      if (!runner) return
      if (!runner.busy) {
        request('actions/runners/' + id, 'DELETE')
        return
      }
    } catch (error) {
      // Recheck identity after a lost response, automatic removal or busy race.
      if (!transient(error) && !/HTTP (404|422)/.test(error.message)) throw error
      if (Date.now() >= deadline) throw error
    }
    assert(Date.now() < deadline, 'GitHub still marks ' + label + ' busy after cancellation')
    await wait(4000)
  }
}

function unassigned(job, status = 'queued') {
  return (
    job?.status === status &&
    (job.runner_id === 0 || job.runner_id === null) &&
    !job.runner_name &&
    Array.isArray(job.steps) &&
    job.steps.length === 0
  )
}

function matchesRun(run, id, branch, sha, title, workflow) {
  return (
    isRehearsal(run, sha, repoId, workflow) &&
    run.id === id &&
    run.head_branch === branch &&
    run.display_title === title &&
    run.actor?.id === ownerId &&
    run.run_attempt === 1
  )
}

// The guest installs this hook before the listener connects. Only the exact
// release job may reach the checkout step, even if a different job asks for it.
export function jobCheck(id, sha, checkUpgrades = false) {
  const { workflow, job } = checkUpgrades ? upgrades : packages
  assert(Number.isSafeInteger(id) && id > 0 && /^[a-f0-9]{40}$/.test(sha))
  return `[[ "$GITHUB_REPOSITORY_ID" == ${repoId} && "$GITHUB_ACTOR_ID" == ${ownerId} ]] || exit 1
[[ "$GITHUB_RUN_ID" == ${id} && "$GITHUB_RUN_ATTEMPT" == 1 && "$GITHUB_SHA" == ${sha} ]] || exit 1
[[ "$GITHUB_EVENT_NAME" == workflow_dispatch && "$GITHUB_REF_TYPE" == branch ]] || exit 1
[[ "$GITHUB_WORKFLOW_REF" == "${repo}/.github/workflows/${workflow}.yml@$GITHUB_REF" && "$GITHUB_JOB" == ${job} ]] || exit 1`
}

export async function rehearse({
  branch,
  sha,
  waitSeconds,
  checkUpgrades = false,
  windowsLinuxRun,
  request = api,
  vm = withMacRunner,
  signal,
  delay = (ms, cleanup = false) => pause(ms, null, cleanup ? {} : { signal }),
}) {
  assert(branch && /^[a-f0-9]{40}$/.test(sha), 'Run from a pushed release branch')
  assert(
    Number.isInteger(waitSeconds) && waitSeconds >= 0 && waitSeconds <= 840,
    'Set RILLO_MAC_WAIT_SECONDS to 0–840',
  )
  if (windowsLinuxRun !== undefined)
    assert(
      !checkUpgrades &&
        /^[1-9]\d*$/.test(windowsLinuxRun) &&
        Number.isSafeInteger(Number(windowsLinuxRun)),
      'Expected a Windows and Linux package run ID',
    )
  const { workflow, title, macName } = checkUpgrades ? upgrades : packages
  const windowsTitle = title + ' Windows and Linux'
  const hostedTitle = title + ' with hosted Mac'
  const localTitle = title + ' with local Mac'
  const checkHead = () => {
    signal?.throwIfAborted()
    const ref = request('git/ref/heads/' + encodeURIComponent(branch))
    assert.equal(ref.object.sha, sha, 'Push this exact commit before rehearsing')
  }
  // Only retry creates when gh failed to establish TLS to the original API
  // endpoint. A timeout after sending the request could mean it already ran.
  const create = (path, body) => {
    const handshake =
      'Post "https://api.github.com/repos/' +
      repo +
      '/' +
      path +
      '": net/http: TLS handshake timeout'
    for (let attempt = 1; ; attempt++) {
      try {
        return request(path, 'POST', body)
      } catch (error) {
        if (attempt === 3 || !error.message.endsWith(handshake)) throw error
        checkHead()
      }
    }
  }
  const dispatch = (targets, peer) => {
    const inputs = checkUpgrades
      ? targets === 'linux-restart'
        ? { updates: true, baseline: 'linux-restart' }
        : { updates: true, baseline: 'previous-to-checkout', targets }
      : { targets }
    if (!checkUpgrades && peer) inputs.windows_linux_run = String(peer)
    const result = create('actions/workflows/' + workflow + '.yml/dispatches', {
      ref: branch,
      inputs,
    })
    const id = result.workflow_run_id
    assert(Number.isSafeInteger(id) && id > 0)
    console.log(targets, result.html_url)
    return id
  }
  const run = (id) => request('actions/runs/' + id)
  const checkedRun = (id, title) => {
    const state = run(id)
    assert(
      matchesRun(state, id, branch, sha, title, workflow),
      'The release run changed. Leaving it alone.',
    )
    return state
  }
  // A fresh run may return 404 before its title and trigger metadata appear.
  // Retry only this initial lookup. Never dispatch again or act on a partial record.
  const waitForRecord = async (id, title) => {
    for (let i = 0; i < 6; i++) {
      try {
        if (matchesRun(run(id), id, branch, sha, title, workflow)) return
      } catch (error) {
        if (!/HTTP 404\b/.test(error?.message)) throw error
      }
      await delay(2000)
    }
    checkedRun(id, title)
  }
  const mac = (id) => {
    const { jobs } = request('actions/runs/' + id + '/attempts/1/jobs')
    const builds = jobs.filter(
      (job) =>
        job.conclusion !== 'skipped' &&
        (job.name === macName ||
          job.name.startsWith('Build and test ') ||
          job.name.startsWith('Update Rillo on ')),
    )
    assert(builds.length <= 1, 'Expected a separate Mac run')
    return builds.find((job) => job.name === macName)
  }
  checkHead()
  // An explicitly requested Mac retry must keep the original peer. Check
  // its source before dispatch and reject missing or expired uploads.
  const peer = windowsLinuxRun === undefined ? dispatch('windows-linux') : Number(windowsLinuxRun)
  if (windowsLinuxRun !== undefined) {
    const previous = checkedRun(peer, windowsTitle)
    assert(
      previous.status === 'queued' ||
        previous.status === 'in_progress' ||
        (previous.status === 'completed' && (await windowsLinux(peer, sha, repoId, request))),
      'The original Windows and Linux builds failed or are no longer available.',
    )
    console.log('windows-linux', previous.html_url)
    checkHead()
  }
  const hosted = waitSeconds > 0 ? dispatch('mac', peer) : null
  // Release assembly already waits for its peer. The independent upgrade
  // checks have no assembly step, so the command must wait for all three.
  const restart = checkUpgrades ? dispatch('linux-restart') : null
  const runs = (macID) => (restart ? [macID, peer, restart] : [macID])
  if (windowsLinuxRun === undefined) await waitForRecord(peer, windowsTitle)
  if (restart) await waitForRecord(restart, 'Check Linux restart')
  if (hosted) await waitForRecord(hosted, hostedTitle)
  const until = Date.now() + 16 * 60 * 1000
  while (hosted) {
    const state = checkedRun(hosted, hostedTitle)
    if (state.status === 'completed') return runs(hosted)
    const job = mac(hosted)
    if (job && !unassigned(job)) return runs(hosted)
    if (job && Date.now() - Date.parse(job.created_at) >= waitSeconds * 1000) break
    if (Date.now() > until) return runs(hosted)
    await delay(8000)
  }

  // VM setup can take time. Recheck the branch, both runs and the actual job
  // immediately before switching. Never cancel a job which has started a step.
  const canBuildLocally = () => {
    checkHead()
    const other = checkedRun(peer, windowsTitle)
    if (other.status === 'completed' && other.conclusion !== 'success') {
      assert(hosted, 'The Windows and Linux rehearsal failed.')
      return false
    }
    if (!hosted) return true
    const state = checkedRun(hosted, hostedTitle)
    return state.status !== 'completed' && unassigned(mac(hosted))
  }
  const cancel = async (id) => {
    const cleanup = id !== hosted
    for (let attempt = 1; ; attempt++) {
      try {
        request('actions/runs/' + id + '/cancel', 'POST')
        return true
      } catch (error) {
        if (!transient(error) && !/HTTP 409/.test(error.message)) throw error
        await delay(2000, cleanup)
        const state = checkedRun(id, cleanup ? localTitle : hostedTitle)
        if (state.status === 'completed') return true
        // A timeout may mean the cancellation succeeded, or that capacity
        // opened. Never retry a cancellation against an assigned hosted Mac.
        if (!cleanup && !canBuildLocally()) return false
        if (attempt === 3) throw error
      }
    }
  }
  if (!canBuildLocally()) return runs(hosted)
  console.log(
    hosted
      ? 'The hosted Mac is still queued. Preparing the local fallback.'
      : 'Using the local Mac immediately.',
  )
  let busyUntil
  const retryBusy = async () => {
    if (!busyUntil) {
      busyUntil = Date.now() + 15 * 60 * 1000
      console.log('The Mac is at its VM limit. Waiting for a free slot.')
    }
    if (Date.now() >= busyUntil) {
      assert(hosted, 'No local VM slot became available in 15 minutes.')
      console.log('No local VM slot became available. Keeping the hosted Mac job.')
      return false
    }
    await delay(15000)
    return canBuildLocally()
  }
  const ids = await vm(
    runnerDownload(request),
    async (connect, decline) => {
      if (!canBuildLocally()) return runs(hosted)
      const local = dispatch('local-mac', peer)
      const label = 'rillo-mac-' + local + '-1'
      let registration
      let failure
      let switched = false
      try {
        await waitForRecord(local, localTitle)
        const deadline = Date.now() + 120000
        for (;;) {
          const state = checkedRun(local, localTitle)
          assert(state.status !== 'completed' && Date.now() < deadline, 'Local job did not queue')
          const job = mac(local)
          if (job && unassigned(job)) {
            assert.deepEqual(job.labels, [label])
            break
          }
          await delay(4000)
        }
        if (!canBuildLocally()) return runs(hosted)
        registration = create('actions/runners/generate-jitconfig', {
          name: label,
          runner_group_id: 1,
          labels: [label],
        })
        assert.equal(registration.runner.name, label)
        assert(registration.encoded_jit_config)
        if (!canBuildLocally()) return runs(hosted)
        // Hold the local job before checkout until GitHub confirms the hosted
        // Mac never ran. A busy runner or failed test cannot trigger a fallback.
        console.log('Connecting the one-job Mac runner for', local)
        const proceed = await connect({
          label,
          check: jobCheck(local, sha, checkUpgrades),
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
        if (!canBuildLocally()) return runs(hosted)
        signal?.throwIfAborted()
        if (hosted) {
          if (!(await cancel(hosted))) return runs(hosted)
          // GitHub updates the run and its jobs separately. Wait for both
          // records and check the job again for an assignment in that gap.
          const deadline = Date.now() + 90000
          for (;;) {
            const final = checkedRun(hosted, hostedTitle)
            const job = mac(hosted)
            if (final.status === 'completed' && job?.status === 'completed') {
              assert(
                final.conclusion === 'cancelled' &&
                  unassigned(job, 'completed') &&
                  job.conclusion === 'cancelled',
                'The hosted Mac was assigned during cancellation. Review the run before retrying.',
              )
              break
            }
            assert(Date.now() < deadline, 'GitHub did not confirm the hosted cancellation')
            await delay(2000)
          }
        }
        console.log(
          'Running the Mac',
          checkUpgrades ? 'upgrade checks' : 'package and installer tests',
          'locally',
        )
        await proceed()
        switched = true
        return runs(local)
      } catch (error) {
        failure = error
        throw error
      } finally {
        const cleanupErrors = []
        const cleanup = async (step) => {
          try {
            await step()
          } catch (error) {
            cleanupErrors.push(error)
          }
        }
        if (!switched) {
          await cleanup(() => {
            if (checkedRun(local, localTitle).status !== 'completed') return cancel(local)
          })
          if (registration) await cleanup(decline)
        }
        if (registration)
          await cleanup(() =>
            removeRunner(request, label, registration.runner.id, (ms) => delay(ms, true)),
          )
        if (cleanupErrors.length) {
          const errors = [failure, ...cleanupErrors].filter(Boolean)
          throw new AggregateError(errors, errors.map((e) => e.message).join('\n'))
        }
      }
    },
    signal,
    retryBusy,
  )
  // The VM can yield to a hosted job while waiting for local capacity.
  return ids ?? runs(hosted)
}

async function main() {
  const [mode, windowsLinuxRun] = process.argv.slice(2)
  if (mode === '--prepare-mac' && process.argv.length === 3) {
    prepareMac(runnerDownload(api))
    console.log('The build image and runner are cached. No workflow was started.')
    return
  }
  const checkUpgrades = mode === '--upgrades'
  assert(
    process.argv.length === 2 ||
      (checkUpgrades && process.argv.length === 3) ||
      (mode === '--windows-linux-run' && process.argv.length === 4),
    'Expected --prepare-mac, --upgrades or --windows-linux-run RUN_ID',
  )
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const stop = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => stop.abort())
  const ids = await rehearse({
    checkUpgrades,
    windowsLinuxRun,
    signal: stop.signal,
    branch: git('branch', '--show-current'),
    sha: git('rev-parse', 'HEAD'),
    waitSeconds: Number(process.env.RILLO_MAC_WAIT_SECONDS || 120),
  })
  const pending = new Set(ids)
  for (const id of pending)
    console.log('Waiting for https://github.com/' + repo + '/actions/runs/' + id)
  while (pending.size) {
    for (const id of pending) {
      const run = api('actions/runs/' + id)
      if (run.status !== 'completed') continue
      assert.equal(
        run.conclusion,
        'success',
        'Rehearsal ' + run.conclusion + '. Review ' + run.html_url + ' before tagging.',
      )
      pending.delete(id)
    }
    if (pending.size) await pause(15000, null, { signal: stop.signal })
  }
  console.log(
    checkUpgrades
      ? 'All pre-tag upgrade checks passed.'
      : 'All five targets passed. The nine downloads are ready for a matching tag.',
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
