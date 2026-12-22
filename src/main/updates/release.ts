import { bundleFromJSON, isBundleWithDsseEnvelope } from '@sigstore/bundle'
import { TrustedRoot } from '@sigstore/protobuf-specs'
import { toSignedEntity, toTrustMaterial, Verifier } from '@sigstore/verify'
import type { UpdateKind } from '../../shared/updates'
import roots from './trusted_root.json'

export const repo = 'mkuziuk/rillo'
export const project = 'https://github.com/' + repo
export const api = 'https://api.github.com/repos/' + repo
export const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
export class UpdateError extends Error {}
export type Candidate = { version: string; name: string; hash: string; size: number }
export type Release = Candidate & { commit: string }

export function isNewer(version: string, current: string) {
  if (!versionPattern.test(version) || !versionPattern.test(current)) return false
  const old = current.split('.').map(Number)
  for (const [i, n] of version.split('.').map(Number).entries()) {
    if (n !== old[i]) return n > old[i]
  }
  return false
}

export function updateKind(platform: string, portable: boolean): UpdateKind {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') return portable ? 'zip' : 'setup'
  if (platform === 'linux') return portable ? 'tar' : 'deb'
  throw new UpdateError('Updates are unavailable on this system.')
}

// The repository was renamed after v1.9.1. Signed source URLs are immutable.
export function releaseProject(version: string) {
  if (!versionPattern.test(version)) throw new UpdateError('Invalid release version.')
  return isNewer(version, '1.9.1') ? project : 'https://github.com/mkuziuk/folio'
}

// Preserve existing release links and installer filenames.
export function fileName(kind: UpdateKind, arch: string) {
  if (kind === 'mac') {
    if (arch !== 'arm64') throw new UpdateError('Rillo for Mac requires Apple silicon.')
    return 'Folio-macOS-arm64.dmg'
  }
  if (arch !== 'arm64' && arch !== 'x64') throw new UpdateError('This processor is not supported.')
  return {
    setup: 'Folio-Windows-' + arch + '-Setup.exe',
    zip: 'Folio-Windows-' + arch + '.zip',
    deb: 'Folio-Linux-' + arch + '.deb',
    tar: 'Folio-Linux-' + arch + '.tar.gz',
  }[kind]
}

export function candidate(
  value: unknown,
  current: string,
  kind: UpdateKind,
  arch: string,
): Candidate | null {
  const item = value as {
    tag_name?: string
    draft?: boolean
    prerelease?: boolean
    assets?: { name: string; digest: string; size: number }[]
  }
  const version =
    typeof item?.tag_name === 'string' && item.tag_name.startsWith('v')
      ? item.tag_name.slice(1)
      : ''
  if (
    item?.draft !== false ||
    item.prerelease !== false ||
    !versionPattern.test(version) ||
    !versionPattern.test(current)
  ) {
    throw new UpdateError('Rillo could not confirm the latest stable version.')
  }
  if (!isNewer(version, current)) return null
  const name = fileName(kind, arch)
  const files = Array.isArray(item.assets) ? item.assets.filter((a) => a?.name === name) : []
  const asset = files[0]
  if (
    files.length !== 1 ||
    typeof asset.digest !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 768 * 1024 * 1024
  ) {
    throw new UpdateError('No verified download is available for this device yet. Try again later.')
  }
  return { version, name, hash: asset.digest.slice(7), size: asset.size }
}

// The public API returns untrusted records. Only the signed DSSE payload, a
// matching Actions certificate and a verified transparency log can authorize code.
export function verifyRelease(file: Candidate, response: unknown): Release {
  const records = (response as { attestations?: { bundle?: unknown }[] })?.attestations
  const sourceProject = releaseProject(file.version)
  const ref = 'refs/tags/v' + file.version
  const workflow = sourceProject + '/.github/workflows/release.yml@' + ref
  if (Array.isArray(records)) {
    const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(roots)))
    for (const record of records.slice(0, 8)) {
      try {
        const bundle = bundleFromJSON(record.bundle)
        if (!isBundleWithDsseEnvelope(bundle)) continue
        const envelope = bundle.content.dsseEnvelope
        if (
          envelope.payloadType !== 'application/vnd.in-toto+json' ||
          envelope.signatures.length !== 1
        )
          continue
        const signer = verifier.verify(toSignedEntity(bundle), {
          extensions: { issuer: 'https://token.actions.githubusercontent.com' },
          // Fulcio certificate extensions bind the workflow to this GitHub-hosted
          // repository, even if a different owner later reuses the same name.
          oids: [
            [11, 'github-hosted'],
            [14, ref],
            [15, '1500944744'],
            [17, '33465753'],
            [20, 'push'],
          ].map(([id, value]) => ({
            oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, Number(id)] },
            value: Buffer.from(String(value)),
          })),
        })
        if (signer.identity?.subjectAlternativeName !== workflow) continue
        const data = JSON.parse(envelope.payload.toString('utf8'))
        const build = data.predicate?.buildDefinition
        const source = build?.resolvedDependencies?.find(
          (dep: { uri: string }) => dep.uri === 'git+' + sourceProject + '@' + ref,
        )
        const commit = source?.digest?.gitCommit
        if (
          data._type !== 'https://in-toto.io/Statement/v1' ||
          data.predicateType !== 'https://slsa.dev/provenance/v1' ||
          build?.buildType !== 'https://actions.github.io/buildtypes/workflow/v1' ||
          data.predicate?.runDetails?.builder?.id !== workflow ||
          typeof commit !== 'string' ||
          !/^[a-f0-9]{40}$/.test(commit) ||
          !Array.isArray(data.subject) ||
          !data.subject.some(
            (s: { name: string; digest?: { sha256?: string } }) =>
              s.name === file.name && s.digest?.sha256 === file.hash,
          )
        )
          continue
        return { ...file, commit }
      } catch {
        // Several workflows can publish records for the same digest.
      }
    }
  }
  throw new UpdateError('Rillo could not verify the release signature. Nothing was installed.')
}
