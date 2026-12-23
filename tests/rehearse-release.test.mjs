import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jobCheck, rehearse } from '../scripts/rehearse-release.mjs'

const sha = 'a'.repeat(40)
const branch = 't3/release'
const repository = { id: 1500944744 }
const queued = {
  status: 'queued',
  name: 'Build and test macOS arm64',
  steps: [],
  runner_name: '',
  runner_id: 0,
  created_at: '2026-01-01T10:00:00Z',
}

function fixture(checkUpgrades = false) {
  const workflow = checkUpgrades ? 'checks' : 'release'
  const job = checkUpgrades
    ? { ...queued, name: 'Update the installed reader on macOS (arm64, previous-to-checkout)' }
    : queued
  const local = { ...job, labels: ['rillo-mac-13-1'] }
  const state = {
    head: sha,
    titles: checkUpgrades
      ? [
          'Upgrade Windows and Linux',
          'Upgrade with hosted Mac',
          'Upgrade with local Mac',
          'Check Linux restart',
        ]
      : ['Release Windows and Linux', 'Release with hosted Mac', 'Release with local Mac'],
    peer: {},
    hosted: {},
    job: { ...job },
    local,
    dispatches: [],
    cancelled: [],
    removed: [],
    registration: false,
  }
  const proceed = vi.fn()
  const connect = vi.fn(async ({ label }) => {
    Object.assign(local, { status: 'in_progress', runner_id: 77, runner_name: label })
    return proceed
  })
  const decline = vi.fn()
  const vm = vi.fn(async (_, work, signal, retryBusy) => {
    while (state.noSlot) {
      if (!(await retryBusy())) return
    }
    return work(connect, decline)
  })
  const beforeRequest = vi.fn()
  const request = vi.fn((path, method, data) => {
    beforeRequest(path, method)
    if (path === 'git/ref/heads/t3%2Frelease') return { object: { sha: state.head } }
    if (path === 'actions/runs/11/artifacts') return { artifacts: state.uploads || [] }
    if (path === 'actions/workflows/' + workflow + '.yml/dispatches' && method === 'POST') {
      state.dispatches.push(data)
      return {
        workflow_run_id:
          data.inputs.baseline === 'linux-restart'
            ? 14
            : { 'windows-linux': 11, mac: 12, 'local-mac': 13 }[data.inputs.targets],
      }
    }
    if (path === 'actions/runners/downloads')
      return [
        {
          os: 'osx',
          architecture: 'arm64',
          sha256_checksum: 'f'.repeat(64),
          download_url:
            'https://github.com/actions/runner/releases/download/v2.0.0/actions-runner-osx-arm64-2.0.0.tar.gz',
        },
      ]
    if (path === 'actions/runners/generate-jitconfig' && method === 'POST') {
      expect(data.labels).toEqual(['rillo-mac-13-1'])
      state.registration = true
      return { runner: { id: 77, name: data.name }, encoded_jit_config: 'test-configuration' }
    }
    if (path === 'actions/runners?name=rillo-mac-13-1')
      return {
        runners: [
          ...(state.gone ? [] : [{ id: 77, name: 'rillo-mac-13-1', busy: state.busy }]),
          { id: 88, name: 'another' },
        ],
      }
    if (path === 'actions/runners/77' && method === 'DELETE') {
      if (state.removeRace) {
        state.gone = true
        throw Error('HTTP 404')
      }
      state.removed.push(77)
      return
    }
    const match = /^actions\/runs\/(11|12|13|14)(.*)$/.exec(path)
    if (!match) throw Error(path)
    const id = Number(match[1])
    if (match[2] === '/attempts/1/jobs') {
      if (id === 12 && state.hosted.status === 'completed' && state.delayedCancellation) {
        state.delayedCancellation = false
        return { jobs: [queued] }
      }
      return { jobs: [id === 12 ? state.job : state.local] }
    }
    if (match[2] === '/cancel' && method === 'POST') {
      state.cancelled.push(id)
      if (id === 12) {
        state.hosted = { status: 'completed', conclusion: 'cancelled' }
        state.job = { ...state.job, ...state.hosted, ...state.lateAssignment }
      }
      return
    }
    if (match[2]) throw Error(path)
    return {
      id,
      repository,
      head_repository: repository,
      head_sha: sha,
      head_branch: branch,
      actor: { id: 33465753 },
      event: 'workflow_dispatch',
      path: '.github/workflows/' + workflow + '.yml',
      run_attempt: 1,
      status: 'in_progress',
      display_title: state.titles[id - 11],
      ...(id === 11 ? state.peer : id === 12 ? state.hosted : {}),
    }
  })
  const delay = vi.fn(async (ms) => vi.advanceTimersByTime(ms))
  const allRuns = (waitSeconds = 120, windowsLinuxRun) =>
    rehearse({ sha, branch, request, waitSeconds, vm, delay, checkUpgrades, windowsLinuxRun })
  const start = async (waitSeconds = 120) => (await allRuns(waitSeconds))[0]
  return { start, allRuns, state, vm, connect, proceed, decline, delay, beforeRequest }
}

describe('Mac capacity fallback', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(queued.created_at))
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('switches only the pre-tag Mac upgrade job and watches both remaining checks', async () => {
    const { state, allRuns, connect, proceed } = fixture(true)
    expect(await allRuns()).toEqual([13, 11, 14])
    const baseline = 'previous-to-checkout'
    expect(state.dispatches.map((d) => d.inputs)).toEqual([
      { updates: true, baseline, targets: 'windows-linux' },
      { updates: true, baseline, targets: 'mac' },
      { updates: true, baseline: 'linux-restart' },
      { updates: true, baseline, targets: 'local-mac' },
    ])
    expect(state.cancelled).toEqual([12])
    expect(connect.mock.calls[0][0].check).toBe(jobCheck(13, sha, true))
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('keeps an assigned hosted Mac upgrade and both other upgrade checks', async () => {
    const { state, allRuns, vm } = fixture(true)
    state.job.runner_id = 20
    expect(await allRuns()).toEqual([12, 11, 14])
    expect(state.cancelled).toEqual([])
    expect(vm).not.toHaveBeenCalled()
  })

  it('runs a direct local upgrade without any hosted Mac when the wait is zero', async () => {
    const { state, allRuns, proceed } = fixture(true)
    expect(await allRuns(0)).toEqual([13, 11, 14])
    expect(state.dispatches.map((d) => d.inputs.targets)).toEqual([
      'windows-linux',
      undefined,
      'local-mac',
    ])
    expect(state.cancelled).toEqual([])
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('switches only the queued Mac after the grace period, preserving the Windows and Linux run', async () => {
    const { state, start, connect, proceed, decline, vm } = fixture()
    expect(await start()).toBe(13)
    expect(Date.now() - Date.parse(queued.created_at)).toBe(120000)
    expect(state.dispatches).toEqual([
      { ref: branch, inputs: { targets: 'windows-linux' } },
      { ref: branch, inputs: { targets: 'mac', windows_linux_run: '11' } },
      { ref: branch, inputs: { targets: 'local-mac', windows_linux_run: '11' } },
    ])
    expect(state.cancelled).toEqual([12])
    expect(vm).toHaveBeenCalledOnce()
    const [{ check, config }] = connect.mock.calls[0]
    expect(check).not.toContain('test-configuration')
    expect(config).toBe('test-configuration')
    expect(proceed).toHaveBeenCalledOnce()
    expect(decline).not.toHaveBeenCalled()
    expect(state.removed).toEqual([77])
  })

  it('goes directly to the local Mac with a zero wait and keeps the same hosted Windows and Linux builds', async () => {
    const { state, start, proceed } = fixture()
    expect(await start(0)).toBe(13)
    expect(state.dispatches).toEqual([
      { ref: branch, inputs: { targets: 'windows-linux' } },
      { ref: branch, inputs: { targets: 'local-mac', windows_linux_run: '11' } },
    ])
    expect(proceed).toHaveBeenCalledOnce()
    expect(state.cancelled).toEqual([])
    expect(state.removed).toEqual([77])
  })

  it('can retry only the Mac while the original four packages are still building', async () => {
    const { state, allRuns, proceed } = fixture()
    expect(await allRuns(0, '11')).toEqual([13])
    expect(state.dispatches).toEqual([
      { ref: branch, inputs: { targets: 'local-mac', windows_linux_run: '11' } },
    ])
    expect(state.cancelled).toEqual([])
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('can keep a completed peer with four matching uploads and try the hosted Mac first', async () => {
    const { state, allRuns, vm } = fixture()
    state.peer = { status: 'completed', conclusion: 'success' }
    state.uploads = ['Windows-x64', 'Windows-arm64', 'Linux-x64', 'Linux-arm64'].map(
      (target, index) => ({
        name: 'Rillo-' + target,
        id: index + 10,
        expired: false,
        size_in_bytes: 123,
        digest: 'sha256:' + 'b'.repeat(64),
        workflow_run: { id: 11, head_sha: sha },
      }),
    )
    state.job.runner_id = 17
    expect(await allRuns(120, '11')).toEqual([12])
    expect(state.dispatches).toEqual([
      { ref: branch, inputs: { targets: 'mac', windows_linux_run: '11' } },
    ])
    expect(vm).not.toHaveBeenCalled()
  })

  it.each([
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'another' },
    { actor: { id: 21 } },
    { display_title: 'Release with hosted Mac' },
    { status: 'completed', conclusion: 'failure' },
    { status: 'completed', conclusion: 'success' }, // no uploads
  ])('refuses an unsuitable package peer before any dispatch %j', async (peer) => {
    const { state, allRuns, vm } = fixture()
    state.peer = peer
    await expect(allRuns(120, '11')).rejects.toThrow()
    expect(state.dispatches).toEqual([])
    expect(state.cancelled).toEqual([])
    expect(vm).not.toHaveBeenCalled()
  })

  it('rejects invalid run IDs and upgrade requests before dispatch', async () => {
    for (const upgrades of [true, false]) {
      const { state, allRuns } = fixture(upgrades)
      for (const id of upgrades ? ['11'] : ['', '0', '-1', '1e3', '9007199254740992'])
        await expect(allRuns(0, id)).rejects.toThrow('package run ID')
      expect(state.dispatches).toEqual([])
    }
  })

  it('waits for the initial GitHub record to populate before deciding whether to switch', async () => {
    const { state, start, delay } = fixture()
    state.hosted = { display_title: 'Release' }
    state.job.runner_id = 16
    delay.mockImplementationOnce(async () => {
      state.hosted = {}
    })
    expect(await start()).toBe(12)
    expect(delay).toHaveBeenCalledWith(2000)
    expect(state.registration).toBe(false)
    expect(state.cancelled).toEqual([])
  })

  it('waits for a newly dispatched Mac run to appear without dispatching it twice', async () => {
    const { state, start, beforeRequest, connect } = fixture()
    let lookups = 0
    beforeRequest.mockImplementation((path) => {
      if (path !== 'actions/runs/13') return
      lookups++
      if (lookups === 1) throw Error('gh: Not Found (HTTP 404)')
      state.titles[2] = lookups === 2 ? 'Release' : 'Release with local Mac'
    })
    expect(await start()).toBe(13)
    expect(state.dispatches).toHaveLength(3)
    expect(connect).toHaveBeenCalledOnce()
    expect(state.cancelled).toEqual([12])
  })

  it('keeps the hosted Mac if it starts before the local run becomes visible', async () => {
    const { state, start, beforeRequest } = fixture()
    beforeRequest.mockImplementation((path) => {
      if (path === 'actions/runs/13' && !state.job.runner_id) {
        state.job.runner_id = 17
        throw Error('HTTP 404')
      }
    })
    expect(await start()).toBe(12)
    expect(state.registration).toBe(false)
    expect(state.cancelled).toEqual([13])
  })

  it.each([404, 403])('stops safely when the run lookup keeps returning HTTP %i', async (code) => {
    const { state, start, beforeRequest, delay } = fixture()
    beforeRequest.mockImplementation((path) => {
      if (path === 'actions/runs/12') throw Error('HTTP ' + code)
    })
    await expect(start()).rejects.toThrow('HTTP ' + code)
    expect(delay).toHaveBeenCalledTimes(code === 404 ? 6 : 0)
    expect(state.registration).toBe(false)
    expect(state.cancelled).toEqual([])
  })

  it('leaves mismatched records alone when they stay inconsistent', async () => {
    const { state, start, vm } = fixture()
    state.hosted = { actor: { id: 21 } }
    await expect(start()).rejects.toThrow('release run changed')
    expect(vm).not.toHaveBeenCalled()
    expect(state.cancelled).toEqual([])
  })

  it('rejects invalid waits before starting a run', async () => {
    const { state, start } = fixture()
    for (const n of [-1, 0.1, 841, NaN])
      await expect(start(n)).rejects.toThrow('RILLO_MAC_WAIT_SECONDS')
    expect(state.dispatches).toEqual([])
  })

  it.each([
    { status: 'in_progress' },
    { runner_name: 'mac' },
    { runner_id: 23 },
    { steps: [{ name: 'npm test' }] },
    { status: 'completed', conclusion: 'failure' },
    { status: 'completed', conclusion: 'cancelled' },
  ])('does not replace an assigned or completed job %j', async (changes) => {
    const { state, start, vm } = fixture()
    Object.assign(state.job, changes)
    expect(await start()).toBe(12)
    expect(state.cancelled).toEqual([])
    expect(vm).not.toHaveBeenCalled()
  })

  it('leaves the hosted Mac alone when the VM cannot boot', async () => {
    const { state, start, vm } = fixture()
    vm.mockRejectedValueOnce(Error('No VM'))
    await expect(start()).rejects.toThrow('No VM')
    expect(state.dispatches).toHaveLength(2)
    expect(state.cancelled).toEqual([])
  })

  it('waits for a VM slot without duplicating builds or registering an idle runner', async () => {
    const { state, start, delay, proceed } = fixture()
    state.noSlot = true
    delay.mockImplementation(async (ms) => {
      vi.advanceTimersByTime(ms)
      if (ms !== 15000) return
      expect(state.registration).toBe(false)
      expect(state.dispatches).toHaveLength(2)
      expect(state.cancelled).toEqual([])
      state.noSlot = false
    })
    expect(await start()).toBe(13)
    expect(state.dispatches).toHaveLength(3)
    expect(state.cancelled).toEqual([12])
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('keeps all upgrade runs if GitHub assigns a Mac while the VM slots are full', async () => {
    const { state, allRuns, delay } = fixture(true)
    state.noSlot = true
    delay.mockImplementation(async (ms) => {
      vi.advanceTimersByTime(ms)
      if (ms === 15000) state.job.runner_id = 17
    })
    expect(await allRuns()).toEqual([12, 11, 14])
    expect(state.registration).toBe(false)
    expect(state.dispatches).toHaveLength(3)
    expect(state.cancelled).toEqual([])
  })

  it('keeps the hosted job after 15 minutes without a slot', async () => {
    const { state, start } = fixture()
    state.noSlot = true
    expect(await start()).toBe(12)
    expect(Date.now() - Date.parse(queued.created_at)).toBe(17 * 60 * 1000)
    expect(state.registration).toBe(false)
    expect(state.cancelled).toEqual([])
  })

  it('reports exhausted local capacity in direct mode without inventing a hosted run', async () => {
    const { state, start } = fixture()
    state.noSlot = true
    await expect(start(0)).rejects.toThrow('No local VM slot')
    expect(state.dispatches).toHaveLength(1)
    expect(state.registration).toBe(false)
  })

  it('stops on a moved branch', async () => {
    const { state, connect, start, vm } = fixture()
    vm.mockImplementationOnce(async (_, work) => {
      state.head = 'another'
      return work(connect)
    })
    await expect(start()).rejects.toThrow('Push this exact commit')
    expect(state.cancelled).toEqual([])
    expect(state.registration).toBe(false)
  })

  it('leaves a newly assigned Mac running while preparing the VM', async () => {
    const { state, start, connect, vm } = fixture()
    vm.mockImplementationOnce(async (_, work) => {
      state.job.runner_id = 17
      return work(connect)
    })
    expect(await start()).toBe(12)
    expect(state.dispatches).toHaveLength(2)
    expect(state.cancelled).toEqual([])
  })

  it('waits for the cancellation to show on both the workflow and the individual Mac job', async () => {
    const { state, start, delay, proceed } = fixture()
    state.delayedCancellation = true
    expect(await start()).toBe(13)
    expect(delay).toHaveBeenLastCalledWith(2000)
    expect(state.cancelled).toEqual([12])
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('handles the one-job registration disappearing during cleanup', async () => {
    const { state, start } = fixture()
    state.removeRace = true
    expect(await start()).toBe(13)
    expect(state.gone).toBe(true)
    expect(state.removed).toEqual([])
  })

  it('rechecks the queued Mac after a lost connection without dispatching duplicate builds', async () => {
    const { state, start, beforeRequest, proceed } = fixture()
    let attempts = 0
    beforeRequest.mockImplementation((path) => {
      if (path === 'actions/runs/12/cancel' && ++attempts === 1)
        throw Error('net/http: TLS handshake timeout')
    })
    expect(await start()).toBe(13)
    expect(attempts).toBe(2)
    expect(state.cancelled).toEqual([12])
    expect(state.dispatches).toHaveLength(3)
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('retries creates only when TLS could not connect to that API endpoint', async () => {
    const { state, start, beforeRequest } = fixture()
    const failed = new Set()
    beforeRequest.mockImplementation((path, method) => {
      if (method === 'POST' && !failed.has(path)) {
        failed.add(path)
        throw Error(
          'Post "https://api.github.com/repos/mkuziuk/rillo/' +
            path +
            '": net/http: TLS handshake timeout',
        )
      }
    })
    expect(await start(0)).toBe(13)
    expect(state.dispatches).toHaveLength(2)
    expect(failed.size).toBe(2)
    expect(state.removed).toEqual([77])
  })

  it('never retries a dispatch when the server could have already created it', async () => {
    const { start, beforeRequest } = fixture()
    let attempts = 0
    beforeRequest.mockImplementation((path, method) => {
      if (method === 'POST') {
        attempts++
        throw Error('timeout awaiting response headers')
      }
    })
    await expect(start()).rejects.toThrow('timeout awaiting response headers')
    expect(attempts).toBe(1)
  })

  it('keeps the hosted job if it was assigned during a network timeout', async () => {
    const { state, start, beforeRequest, proceed } = fixture()
    beforeRequest.mockImplementation((path) => {
      if (path === 'actions/runs/12/cancel') {
        state.job.runner_id = 42
        throw Error('net/http: TLS handshake timeout')
      }
    })
    expect(await start()).toBe(12)
    expect(proceed).not.toHaveBeenCalled()
    expect(state.cancelled).toEqual([13])
    expect(state.removed).toEqual([77])
  })

  it('accepts a confirmed cancellation even if GitHub lost the response', async () => {
    const { state, start, beforeRequest, proceed } = fixture()
    beforeRequest.mockImplementation((path) => {
      if (path === 'actions/runs/12/cancel') {
        state.hosted = { status: 'completed', conclusion: 'cancelled' }
        Object.assign(state.job, state.hosted)
        throw Error('connection reset')
      }
    })
    expect(await start()).toBe(13)
    expect(state.cancelled).toEqual([])
    expect(proceed).toHaveBeenCalledOnce()
  })

  it('keeps the listener alive through asynchronous cleanup and retries only its runner', async () => {
    const { state, start, connect, decline, delay, beforeRequest } = fixture()
    connect.mockRejectedValueOnce(Error('lost connection'))
    let cancels = 0
    let deletes = 0
    state.busy = true
    beforeRequest.mockImplementation((path, method) => {
      if (path === 'actions/runs/13/cancel' && ++cancels === 1) throw Error('HTTP 503')
      if (method === 'DELETE') {
        expect(state.busy).toBe(false)
        expect(path).toBe('actions/runners/77')
        if (++deletes === 1) throw Error('TLS handshake timeout')
        if (deletes === 2) throw Error('Runner is currently running a job (HTTP 422)')
      }
    })
    delay.mockImplementation(async (ms, cleanup) => {
      vi.advanceTimersByTime(ms)
      if (ms === 4000 && cleanup) {
        expect(decline).toHaveBeenCalledOnce()
        state.busy = false
      }
    })
    await expect(start()).rejects.toThrow('lost connection')
    expect(state.cancelled).toEqual([13])
    expect(cancels).toBe(2)
    expect(deletes).toBe(3)
    expect(state.removed).toEqual([77])
  })

  it('reports both the original error and a permanent cleanup failure', async () => {
    const { start, connect, beforeRequest } = fixture()
    connect.mockRejectedValueOnce(Error('lost connection'))
    beforeRequest.mockImplementation((_, method) => {
      if (method === 'DELETE') throw Error('HTTP 403')
    })
    await expect(start()).rejects.toThrow('lost connection\nHTTP 403')
  })

  it('keeps the hosted job when capacity opens just before the handoff', async () => {
    const { state, start, connect, proceed } = fixture()
    connect.mockImplementationOnce(async ({ label }) => {
      Object.assign(state.local, { status: 'in_progress', runner_id: 77, runner_name: label })
      state.job.status = 'in_progress'
      return proceed
    })
    expect(await start()).toBe(12)
    expect(proceed).not.toHaveBeenCalled()
    expect(state.cancelled).toEqual([13])
    expect(state.removed).toEqual([77])
  })

  it('refuses to cover up a real job picked up during cancellation', async () => {
    const { state, start, connect, proceed } = fixture()
    state.lateAssignment = { runner_id: 23, steps: [{ name: 'Set up job' }] }
    await expect(start()).rejects.toThrow('assigned during cancellation')
    expect(state.cancelled).toEqual([12, 13])
    expect(state.removed).toEqual([77])
    expect(connect).toHaveBeenCalledOnce()
    expect(proceed).not.toHaveBeenCalled()
  })

  it('does not start local builds for failed Windows or Linux tests', async () => {
    const { state, start, vm } = fixture()
    state.peer = { status: 'completed', conclusion: 'failure' }
    expect(await start()).toBe(12)
    expect(vm).not.toHaveBeenCalled()
  })

  it('preserves the hosted job when the wrong runner claims the local one', async () => {
    const { state, start, connect, proceed } = fixture()
    connect.mockImplementationOnce(async () => {
      Object.assign(state.local, { status: 'in_progress', runner_id: 99, runner_name: 'other' })
      return proceed
    })
    await expect(start()).rejects.toThrow('expected local runner')
    expect(proceed).not.toHaveBeenCalled()
    expect(state.cancelled).toEqual([13])
    expect(state.removed).toEqual([77])
  })

  it('cleans up just its own runner after an interrupted connection', async () => {
    const { state, start, connect } = fixture()
    connect.mockRejectedValueOnce(Error('lost connection'))
    await expect(start()).rejects.toThrow('lost connection')
    expect(state.cancelled).toEqual([13])
    expect(state.removed).toEqual([77])
  })

  it('surfaces local failures after a switch', async () => {
    const { state, start, proceed } = fixture()
    proceed.mockRejectedValueOnce(Error('runner failed'))
    await expect(start()).rejects.toThrow('runner failed')
    expect(state.cancelled).toEqual([12, 13])
    expect(state.removed).toEqual([77])
  })
})

it.skipIf(process.platform === 'win32')(
  'accepts only the intended workflow, owner, job, commit and attempt before checkout',
  () => {
    const ref = 'refs/heads/' + branch
    const allowed = {
      GITHUB_REPOSITORY_ID: '1500944744',
      GITHUB_ACTOR_ID: '33465753',
      GITHUB_RUN_ID: '13',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_SHA: sha,
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF: ref,
      GITHUB_WORKFLOW_REF: 'mkuziuk/rillo/.github/workflows/release.yml@' + ref,
      GITHUB_JOB: 'package',
    }
    const check = (env, upgrades = false) =>
      spawnSync('/bin/bash', ['-eu', '-c', jobCheck(13, sha, upgrades)], { env }).status
    const upgrade = {
      ...allowed,
      GITHUB_WORKFLOW_REF: 'mkuziuk/rillo/.github/workflows/checks.yml@' + ref,
      GITHUB_JOB: 'mac-upgrades',
    }
    expect(check(allowed)).toBe(0)
    expect(check(allowed, true)).toBe(1)
    expect(check(upgrade)).toBe(1)
    expect(check(upgrade, true)).toBe(0)
    expect(check({ ...upgrade, GITHUB_REF_TYPE: 'tag' }, true)).toBe(1)
    for (const key of Object.keys(allowed)) expect(check({ ...allowed, [key]: 'other' })).toBe(1)
  },
)
