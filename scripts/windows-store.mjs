// Produce a Microsoft Store submission, separate from direct-download builds.
// The Store supplies the trusted signature after certification.
import { iconPng } from './icon-art.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const { arch, env, platform } = process
assert(platform === 'win32' && ['arm64', 'x64'].includes(arch), 'Build on the target Windows PC.')

function field(key) {
  const value = env['RILLO_STORE_' + key]?.trim()
  assert(value, 'Set RILLO_STORE_' + key + ' from the product identity in Partner Center.')
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
const identity = field('IDENTITY')
const publisher = field('PUBLISHER')
const publisherName = field('PUBLISHER_NAME')
const name = field('DISPLAY_NAME')
assert.match(identity, /^[A-Za-z0-9.-]{3,50}$/)
assert.match(publisher, /^CN=.+/)
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)

async function findSdk() {
  for (const dir of [env['ProgramFiles(x86)'], env.ProgramFiles].filter(Boolean)) {
    const root = join(dir, 'Windows Kits', '10', 'bin')
    if (!existsSync(root)) continue
    const versions = (await readdir(root)).filter((v) => /^10\.0\.\d+\.\d+$/.test(v))
    for (const sdk of versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) {
      for (const cpu of new Set([arch, 'x64', 'x86'])) {
        const path = join(root, sdk, cpu, 'MakeAppx.exe')
        if (existsSync(path)) return path
      }
    }
  }
  throw new Error('Install the Windows 11 SDK with MakeAppx.exe.')
}

const makeAppx = await findSdk()
const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap10 rescap">
  <Identity Name="${identity}" Publisher="${publisher}" Version="${version}.0" ProcessorArchitecture="${arch}"/>
  <Properties>
    <DisplayName>${name}</DisplayName>
    <PublisherDisplayName>${publisherName}</PublisherDisplayName>
    <Logo>Assets\\Store.png</Logo>
  </Properties>
  <Resources><Resource Language="en-US"/></Resources>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.19041.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
  <Applications>
    <Application Id="Rillo" Executable="Rillo\\Rillo.exe" uap10:RuntimeBehavior="packagedClassicApp" uap10:TrustLevel="mediumIL">
      <uap:VisualElements DisplayName="${name}" Description="Read and annotate books, PDFs and Markdown"
        Square150x150Logo="Assets\\Tile.png" Square44x44Logo="Assets\\Small.png" BackgroundColor="transparent"/>
    </Application>
  </Applications>
</Package>`

async function hash(path) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk)
  return h.digest('hex')
}

const scratch = await mkdtemp(resolve('dist/store-'))
const stage = join(scratch, 'package')
const output = resolve('release/store', 'Rillo-' + version + '-' + arch + '.msix')
try {
  await mkdir(join(stage, 'Assets'), { recursive: true })
  for (const [label, size] of [
    ['Store', 50],
    ['Tile', 150],
    ['Small', 44],
  ]) {
    await writeFile(join(stage, 'Assets', label + '.png'), iconPng(size))
  }
  await writeFile(join(stage, 'AppxManifest.xml'), manifest)
  await cp('release/Rillo', join(stage, 'Rillo'), {
    recursive: true,
    filter: (path) => path !== join('release', 'Rillo', 'INSTALL.txt'),
  })
  await mkdir(resolve('release/store'), { recursive: true })
  const unpacked = join(scratch, 'unpacked')
  const msix = join(scratch, 'Rillo.msix')
  execFileSync(makeAppx, ['pack', '/d', stage, '/p', msix, '/o'], { stdio: 'inherit' })
  execFileSync(makeAppx, ['unpack', '/p', msix, '/d', unpacked, '/o'], { stdio: 'inherit' })
  for (const file of ['Rillo.exe', 'resources/app.asar']) {
    assert.equal(await hash(join(unpacked, 'Rillo', file)), await hash(join('release/Rillo', file)))
  }
  for (const logo of await readdir(join(stage, 'Assets'))) {
    assert.equal(
      await hash(join(unpacked, 'Assets', logo)),
      await hash(join(stage, 'Assets', logo)),
    )
  }
  await cp(msix, output)
  console.log('Verified unsigned Store submission package: ' + output)
} finally {
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
}
