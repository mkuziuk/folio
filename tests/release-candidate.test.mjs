import { describe, expect, it, vi } from 'vitest'
import { findRehearsal, sources, targets, windowsLinux } from '../scripts/release-candidate.mjs'

const release = {
  id: 12,
  path: '.github/workflows/release.yml',
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
  head_sha: 'topic',
  repository: { id: 42 },
  head_repository: { id: 42 },
}

function uploads() {
  return [
    'Rillo-macOS-arm64',
    'Rillo-Windows-x64',
    'Rillo-Linux-arm64',
    'Rillo-Windows-arm64',
    'Rillo-Linux-x64',
    'Verified-checksums',
  ].map((name, i) => ({
    id: 100 + i,
    name,
    workflow_run: { id: release.id, head_sha: release.head_sha },
    digest: 'sha256:' + 'a'.repeat(64),
    size_in_bytes: 123,
    expired: false,
  }))
}

describe('release rehearsals', () => {
  it('accepts only HEAD and the PR head of a two-parent merge with an identical tree', () => {
    function checkout(parents, topicTree) {
      return sources((...args) => {
        switch (args.join(' ')) {
          case 'rev-list --parents -1 HEAD':
            return 'head ' + parents
          case 'rev-parse HEAD^{tree}':
            return 'current'
          case 'rev-parse topic^{tree}':
            return topicTree
          default:
            throw Error('Unexpected Git lookup')
        }
      })
    }
    expect(checkout('main topic', 'current')).toEqual(['head', 'topic'])
    expect(checkout('main topic', 'different')).toEqual(['head'])
    expect(checkout('main topic other', 'current')).toEqual(['head'])
    expect(checkout('main', 'current')).toEqual(['head'])
  })

  it('pins the artifacts from one successful rehearsal, including after a job retry', async () => {
    const get = vi.fn(async (path) => {
      if (path.endsWith('head_sha=head')) return { workflow_runs: [] }
      if (path.endsWith('head_sha=topic'))
        return { workflow_runs: [{ ...release, run_attempt: 2 }] }
      expect(path).toBe('actions/runs/12/artifacts')
      return { artifacts: [...uploads(), { name: 'Failure-macOS-arm64' }] }
    })
    expect(await findRehearsal(['head', 'topic'], 42, get)).toEqual({
      id: 12,
      sha: 'topic',
      artifacts: '100,101,102,103,104,105',
    })
  })

  it.each([
    { event: 'pull_request' },
    { path: '.github/workflows/checks.yml' },
    { head_sha: 'another' },
    { head_repository: { id: 11 } },
    { repository: { id: 11 } },
    { conclusion: 'failure' },
    { status: 'in_progress' },
  ])('does not fetch artifacts for an ineligible run %j', async (changes) => {
    const get = vi.fn(async () => ({ workflow_runs: [{ ...release, ...changes }] }))
    expect(await findRehearsal(['topic'], 42, get)).toBeUndefined()
    expect(get).toHaveBeenCalledOnce()
  })

  it('never mixes missing, expired, ambiguous or foreign uploads into a release', async () => {
    for (const change of [
      (a) => a.pop(),
      (a) => a.shift(),
      (a) => a.push({ ...a[0], id: 999 }),
      (a) => (a[0].name = a[1].name),
      (a) => (a[0].expired = true),
      (a) => (a[1].digest = null),
      (a) => (a[2].workflow_run.id = 99),
      (a) => (a[3].workflow_run.head_sha = 'other'),
    ]) {
      const artifacts = uploads()
      change(artifacts)
      const get = async () => ({ workflow_runs: [release], artifacts })
      expect(await findRehearsal(['topic'], 42, get)).toBeUndefined()
    }
  })
})

describe('split release rehearsals', () => {
  const branch = {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_TYPE: 'branch',
    GITHUB_ACTOR_ID: '17',
    GITHUB_REPOSITORY_OWNER_ID: '17',
    GITHUB_RUN_ID: '12',
    GITHUB_RUN_ATTEMPT: '1',
  }
  const split = { ...branch, TARGETS: 'local-mac', WINDOWS_LINUX_RUN: '34' }
  const other = { ...release, id: 34, display_title: 'Release Windows and Linux' }

  it('keeps the normal five builds, or partitions them exactly once', () => {
    const rest = targets({ ...branch, TARGETS: 'windows-linux' })
    const hosted = targets({ ...split, TARGETS: 'mac' })
    expect(rest).toHaveLength(4)
    expect(hosted).toEqual([{ name: 'macOS', os: 'macos-15', arch: 'arm64' }])
    expect([...hosted, ...rest]).toEqual(targets({ GITHUB_EVENT_NAME: 'push' }))
    expect(targets(split)).toEqual([{ ...hosted[0], os: 'rillo-mac-12-1' }])
  })

  it('blocks local tag, verification, non-owner and unpaired requests', () => {
    for (const change of [
      { GITHUB_EVENT_NAME: 'push' },
      { GITHUB_REF_TYPE: 'tag' },
      { GITHUB_ACTOR_ID: '23' },
      { GITHUB_ACTOR_ID: undefined, GITHUB_REPOSITORY_OWNER_ID: undefined },
      { GITHUB_RUN_ATTEMPT: '2' },
      { GITHUB_RUN_ID: 'invalid' },
      { VERIFY_REHEARSAL: 'true' },
      { TARGETS: 'all' },
      { WINDOWS_LINUX_RUN: '' },
      { WINDOWS_LINUX_RUN: '12' },
      { WINDOWS_LINUX_RUN: '37\nrun=9' },
    ])
      expect(() => targets({ ...split, ...change })).toThrow()
  })

  function pair(changes = {}, alter = () => {}) {
    const [mac, ...windowsLinux] = uploads()
    const sums = windowsLinux.pop()
    sums.name = 'Verified-checksums-34'
    for (const item of windowsLinux) item.workflow_run.id = other.id
    const signed = [mac, sums]
    alter(windowsLinux, signed)
    return async (path) => {
      if (path.endsWith('head_sha=topic')) return { workflow_runs: [other, release] }
      if (path === 'actions/runs/12/artifacts') return { artifacts: signed }
      if (path === 'actions/runs/34') return { ...other, ...changes }
      if (path === 'actions/runs/34/artifacts') return { artifacts: windowsLinux }
      throw Error('Unexpected artifact search ' + path)
    }
  }

  it('rechecks the exact four original Windows and Linux uploads before reusing a Mac', async () => {
    const get = pair()
    expect(await windowsLinux(34, 'topic', 42, get)).toBe('101,102,103,104')
    expect(await findRehearsal(['topic'], 42, get)).toEqual({
      id: 12,
      sha: 'topic',
      artifacts: '100,105',
      peer: 34,
      peerArtifacts: '101,102,103,104',
    })
  })

  it('cannot pair a successful Mac with another commit, workflow or failed run', async () => {
    for (const changes of [
      { id: 35 },
      { head_sha: 'other' },
      { repository: { id: 43 } },
      { head_repository: { id: 43 } },
      { event: 'pull_request' },
      { path: '.github/workflows/checks.yml' },
      { status: 'in_progress' },
      { conclusion: 'cancelled' },
      { conclusion: 'failure' },
      { display_title: 'Release' },
    ])
      expect(await findRehearsal(['topic'], 42, pair(changes))).toBeUndefined()
  })

  it('rejects expired, ambiguous and unrelated artifacts on either side', async () => {
    for (const change of [
      (a) => a.pop(),
      (a) => (a[0].expired = true),
      (a) => (a[0].workflow_run.id = 12),
      (a) => (a[1].id = a[0].id),
      (a, b) => (b[0].digest = null),
      (a, b) => (b[1].name = 'Verified-checksums-12'),
      (a, b) => b.push({ ...b[1], name: 'Verified-checksums-99' }),
    ])
      expect(await findRehearsal(['topic'], 42, pair({}, change))).toBeUndefined()
  })
})
