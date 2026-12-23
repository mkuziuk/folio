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

function fixture() {
  const local = { ...queued, labels: ['rillo-mac-13-1'] }
  const state = {
    head: sha,
    titles: ['Release Windows and Linux', 'Release with hosted Mac', 'Release with local Mac'],
    peer: {},
    hosted: {},
    job: { ...queued },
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
  const vm = vi.fn(async (_, work) => work(connect))
  const request = vi.fn((path, method, data) => {
    if (path === 'git/ref/heads/t3%2Frelease') return { object: { sha: state.head } }
    if (path === 'actions/workflows/release.yml/dispatches' && method === 'POST') {
      state.dispatches.push(data)
      return { workflow_run_id: state.dispatches.length + 10 }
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
          { id: 77, name: 'rillo-mac-13-1' },
          { id: 88, name: 'another' },
        ],
      }
    if (path === 'actions/runners/77' && method === 'DELETE') {
      state.removed.push(77)
      return
    }
    const match = /^actions\/runs\/(11|12|13)(.*)$/.exec(path)
    if (!match) throw Error(path)
    const id = Number(match[1])
    if (match[2] === '/attempts/1/jobs') return { jobs: [id === 12 ? state.job : state.local] }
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
      path: '.github/workflows/release.yml',
      run_attempt: 1,
      status: 'in_progress',
      display_title: state.titles[id - 11],
      ...(id === 11 ? state.peer : id === 12 ? state.hosted : {}),
    }
  })
  const delay = vi.fn(async (ms) => vi.advanceTimersByTime(ms))
  const start = () => rehearse({ sha, branch, request, waitSeconds: 120, vm, delay })
  return { start, state, vm, connect, proceed, delay }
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

  it('switches only the queued Mac after the grace period, preserving the Windows and Linux run', async () => {
    const { state, start, connect, proceed, vm } = fixture()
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
    expect(state.removed).toEqual([77])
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
    const check = (env) => spawnSync('/bin/bash', ['-eu', '-c', jobCheck(13, sha)], { env }).status
    expect(check(allowed)).toBe(0)
    for (const key of Object.keys(allowed)) expect(check({ ...allowed, [key]: 'other' })).toBe(1)
  },
)
