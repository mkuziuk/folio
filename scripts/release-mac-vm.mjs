import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

// The build VM is a fresh, headless copy of a pinned image. No Mac account,
// source directory, agent socket, audio or clipboard is shared with the host.
const image =
  'ghcr.io/cirruslabs/macos-tahoe-base@sha256:a8e1c8305758643f513fdccdd829c2243687c60791083dea42f73f0b7aeb435c'
const caches = join(homedir(), 'Library/Caches')
const hash = (data) => createHash('sha256').update(data).digest('hex')

function tartPath() {
  const local = spawnSync('git', ['config', '--get', 'rillo.tart'], { encoding: 'utf8' })
  return process.env.RILLO_TART || local.stdout?.trim() || 'tart'
}

function runnerArchive({ download_url: url, sha256_checksum: digest }) {
  assert.match(
    url,
    /^https:\/\/github\.com\/actions\/runner\/releases\/download\/v[\d.]+\/actions-runner-osx-arm64-[\d.]+\.tar\.gz$/,
  )
  assert.match(digest, /^[a-f0-9]{64}$/)
  const dir = join(caches, 'rillo-release')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, digest + '.tar.gz')
  if (existsSync(file) && hash(readFileSync(file)) === digest) return file
  const tmp = file + '.' + randomUUID()
  try {
    console.log('Caching the Apple silicon Actions runner')
    execFileSync(
      'curl',
      [
        '-qfsSL',
        '--retry',
        '2',
        '--connect-timeout',
        '15',
        '--max-time',
        '600',
        '--retry-max-time',
        '600',
        '--proto',
        '=https',
        '--proto-redir',
        '=https',
        url,
        '-o',
        tmp,
      ],
      { stdio: 'inherit' },
    )
    assert.equal(hash(readFileSync(tmp)), digest, 'Runner archive checksum mismatch')
    renameSync(tmp, file)
    return file
  } finally {
    rmSync(tmp, { force: true })
  }
}

// Transfer only this release's public runtime ZIP. The guest checks it against
// the pinned npm package again on every download or cache hit.
export function seedElectron(guest) {
  const version = JSON.parse(readFileSync('package.json')).devDependencies.electron
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const key = hash('https://github.com/electron/electron/releases/download/v' + version)
  const name = 'electron-v' + version + '-darwin-arm64.zip'
  const zip = join(caches, 'electron', key, name)
  const sums = 'node_modules/electron/checksums.json'
  if (!existsSync(zip) || !existsSync(sums)) return
  const input = readFileSync(zip)
  if (hash(input) !== JSON.parse(readFileSync(sums))[name]) return
  guest(
    `mkdir -p "$HOME/Library/Caches/electron/${key}"
    cat > "$HOME/Library/Caches/electron/${key}/${name}"`,
    { input },
  )
}

export async function withMacVM(work, signal, retryBusy) {
  assert(process.platform === 'darwin' && process.arch === 'arm64', 'Expected an Apple silicon Mac')
  const tart = tartPath()
  const vm = 'rillo-release-' + randomUUID()
  const env = { ...process.env, TART_NO_AUTO_PRUNE: '1' }
  const invoke = (args, options = {}) =>
    execFileSync(tart, args, { env, stdio: 'inherit', timeout: 120000, ...options })
  const guest = (command, options = {}) =>
    invoke(['exec', ...(options.input ? ['-i'] : []), vm, '/bin/bash', '-ec', command], {
      stdio: [options.input ? 'pipe' : 'ignore', 'inherit', 'inherit'],
      ...options,
    })
  // Keep the listener attached so that we can check its exit status and
  // interrupt it cleanly when the maintainer stops the rehearsal.
  const listen = (command, input) => {
    const listener = spawn(tart, ['exec', '-i', vm, '/bin/bash', '-ec', command], {
      env,
      stdio: ['pipe', 'ignore', 'inherit'],
      signal,
      timeout: 40 * 60 * 1000,
    })
    const exit = once(listener, 'close').catch(() => [null])
    listener.stdin.on('error', () => listener.kill())
    listener.stdin.end(input)
    return { listener, exit }
  }
  let child
  console.log('Preparing disposable build VM', vm)
  signal?.throwIfAborted()
  invoke(['clone', image, vm])
  try {
    invoke(['set', vm, '--random-mac', '--cpu', '6', '--memory', '8192'])
    // Two rehearsals can race for the last VM slot. Retry only Tart's
    // capacity error, reusing this clone, before registering any runner.
    for (;;) {
      signal?.throwIfAborted()
      child = spawn(tart, ['run', '--no-graphics', '--no-audio', '--no-clipboard', vm], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let output = ''
      const capture = (chunk) => {
        output = (output + chunk).slice(-4096)
      }
      child.stdout.on('data', capture)
      child.stderr.on('data', capture)
      const closed = once(child, 'close')
      const deadline = Date.now() + 90000
      while (child.exitCode === null && !child.signalCode) {
        try {
          guest('test "$(stat -f %Su /dev/console)" = "$(id -un)"', {
            stdio: 'ignore',
            timeout: 5000,
          })
          break
        } catch (error) {
          if (Date.now() > deadline) throw error
          await Promise.race([closed, pause(2000, null, { signal })])
        }
      }
      if (child.exitCode === null && !child.signalCode) break
      await closed
      if (!retryBusy || !output.includes('The number of VMs exceeds the system limit'))
        throw Error(output.trim() || 'Tart stopped before the VM was ready')
      if (!(await retryBusy())) return
    }
    guest(`
      set -u
      sw_vers
      [[ "$(uname -m)" == arm64 && $(sysctl -n hw.model) == VirtualMac* ]] || exit 1
      [[ ! -e /Applications/Rillo.app && ! -e "$HOME/Applications/Rillo.app" ]] || exit 1
      [[ ! -e "$HOME/Library/Application Support/Rillo Reader" ]] || exit 1
      xcode-select -p
      xcrun --find swiftc
      git --version
      command -v syspolicy_check
    `)
    return await work(guest, listen)
  } finally {
    if (child?.pid && child.exitCode === null && !child.signalCode)
      spawnSync(tart, ['stop', vm, '--timeout', '10'], { env, timeout: 30000 })
    invoke(['delete', vm])
    console.log('Removed', vm)
  }
}

export function prepareMac(download) {
  execFileSync(tartPath(), ['pull', image], {
    env: { ...process.env, TART_NO_AUTO_PRUNE: '1' },
    stdio: 'inherit',
  })
  runnerArchive(download)
}

export async function withMacRunner(download, work, signal, retryBusy) {
  const archive = runnerArchive(download)
  const run = async (guest, listen) => {
    seedElectron(guest)
    guest(
      `
      mkdir "$HOME/runner"
      cd "$HOME/runner"
      cat > runner.tar.gz
      echo '${download.sha256_checksum}  runner.tar.gz' | shasum -a 256 -c -
      tar -xzf runner.tar.gz
      ./bin/Runner.Listener --version
    `,
      { input: readFileSync(archive) },
    )
    const connect = async ({ label, check, config }) => {
      assert.match(label, /^rillo-mac-[1-9]\d*-1$/)
      const { listener, exit } = listen(
        `
        set -eu
        cd "$HOME/runner"
        cat > "$HOME/check-job.sh" <<'HOOK'
#!/bin/bash
set -eu
${check}
touch "$HOME/claimed"
for i in {1..360}; do
  [[ ! -e "$HOME/decline" ]] || exit 1
  [[ ! -e "$HOME/proceed" ]] || exit 0
  sleep 1
done
exit 1
HOOK
        chmod 700 "$HOME/check-job.sh"
        export ACTIONS_RUNNER_HOOK_JOB_STARTED="$HOME/check-job.sh"
        export RILLO_RELEASE_VM=${label}
        IFS= read -r ACTIONS_RUNNER_INPUT_JITCONFIG
        export ACTIONS_RUNNER_INPUT_JITCONFIG
        exec ./bin/Runner.Listener run </dev/null > "$HOME/runner.log" 2>&1
      `,
        config + '\n',
      )
      // The runner fetches all pinned actions before it invokes the hook.
      const deadline = Date.now() + 4 * 60 * 1000
      for (;;) {
        assert(
          listener.exitCode === null && !listener.signalCode && Date.now() < deadline,
          'The local runner did not claim the expected job.',
        )
        const claimed = guest('if [[ -f "$HOME/claimed" ]]; then echo yes; fi', {
          stdio: ['ignore', 'pipe', 'inherit'],
          encoding: 'utf8',
          timeout: 10000,
        })
        if (claimed.trim() === 'yes') break
        await pause(1500, null, { signal })
      }
      return async () => {
        guest('touch "$HOME/proceed"')
        const [code] = await exit
        assert.equal(code, 0, 'The local Mac runner exited unexpectedly')
      }
    }
    // GitHub can leave the pre-job hook running after accepting cancellation.
    // Tell it to fail before checkout so the one-job listener can disconnect.
    return work(connect, () => guest('touch "$HOME/decline"'))
  }
  return withMacVM(run, signal, retryBusy)
}
