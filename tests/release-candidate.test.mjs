import { describe, expect, it, vi } from 'vitest'
import { findRehearsal, sources } from '../scripts/release-candidate.mjs'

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
