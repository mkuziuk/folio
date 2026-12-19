# Distributing Folio

For regular installs, see the [installation guide](install.md).

The [release workflow](../.github/workflows/release.yml) tests macOS on Apple silicon, plus Windows and Linux on both x64 and Arm64. A manual run builds without publishing. A matching version tag also publishes checksums and [GitHub build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

## In-app updates

The updater checks the public latest release and queries GitHub’s attestations for the matching asset digest. It verifies the Sigstore certificate, workflow identity, repository and owner IDs, release tag, event, hosted runner and signed subject before offering code.

The [trusted root](../src/main/updates/trusted_root.json) is a snapshot of Sigstore’s public `trusted_root.json` verified through its TUF client on 18 December 2026. Refresh it with [Sigstore’s TUF client](https://github.com/sigstore/sigstore-js/tree/main/packages/tuf) when keys rotate. Check both the recorded 1.2.2 fixture and a live release before publishing.

On Mac, Folio checks out the attested commit and builds locally. The helper comes from the incoming release. It moves the verified bundle onto the destination volume before telling the old app to clean up. This also supports 1.3.0, whose Electron runtime can mistake `app.asar` for a directory during cleanup.

The helper waits for a normal quit, swaps the bundles atomically and starts the installed app through Launch Services. The new reader confirms its process ID and version after loading the library. If it exits before then, the helper restores and reopens the previous copy. If the reader is still running after a minute, the helper leaves it alone and retains the previous bundle in the hidden `.folio-install-…` folder next to the app.

The release tests exercise a successful restart and a signed test process that exits during startup. Both tests require a new process with the same test database open and check the saved PDF, page, note, chat and image.

### Testing a public upgrade

Run `gh workflow run checks.yml --ref main -f updates=true -f baseline=published` after publication. This starts from the original 1.8.1 source on a hosted Apple silicon Mac and attested Setup, ZIP, DEB and tar.gz packages on Windows and Ubuntu x64 and Arm64. It imports the same small test library everywhere and opens the upgraded copy to check the data, including the preview and editable strokes in a canvas note. The Mac job uses Launch Services and a normal, disposable desktop profile. Use `baseline=first-updater` to test 1.3.0, the first build with an updater.

To check how the **new** version handles a real older library before publishing, run `gh workflow run checks.yml --ref main -f updates=true -f baseline=previous-to-checkout`. Hosted Windows and Linux machines install the attested previous version, create a test library, and close it. They then install the checkout’s Setup or DEB, or extract its ZIP or tar.gz into a fresh folder. They check the installed version, application archive, documents, reading position, editable canvas, notes and chat. This path does not exercise release discovery, download signatures for the new build or desktop handoff. Run the public upgrade checks after publishing.

For a rehearsal before publication, select `baseline=candidate` and the candidate branch. The Windows and Linux runners build that branch with a temporary 1.2.99 version number to exercise its updater against the existing public release. The Mac handoff and rollback tests run in the release workflow.

On Windows the test captures the shell handoff and checks that Folio quits. A separate step verifies the path, SHA-256 and Internet zone marker again before running the downloaded EXE in unattended mode. Interactive Windows security prompts require a separate manual check. On Linux a temporary file association records which DEB the desktop received, then APT installs that file. Portable upgrades verify the revealed path, extract the archive to a clean directory and reopen the saved library.

## macOS

The current DMG uses an ad hoc app signature. A browser can quarantine it, and macOS may block the copied app without offering an exception.

The [local installer](../scripts/install-mac.sh) builds the checked-out Git revision in a temporary directory. When updating Node.js, verify the pinned macOS Arm64 archive hash against the [Node.js release checksums](https://nodejs.org/dist/).

The Mac release tests mark a disposable DMG as quarantined, verify that the copied app inherits the marker and check that the installer refuses that copy. They then replace a blocked test installation with a fresh build and launch it through Launch Services.

For distribution with Apple’s approval, use a [Developer ID Application certificate](https://developer.apple.com/macos/distribution/), sign the app and nested executables with the hardened runtime, then [notarize and staple the distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/).

Test a fresh browser download on a separate Mac. Check the copied bundle with `syspolicy_check distribution /Applications/Folio.app` on macOS 14 or later. A passing `codesign --verify` alone doesn’t establish Gatekeeper approval.

## Windows

The direct Setup and ZIP downloads are unsigned. CI tests per-user installation, reinstall, removal and the extracted ZIP. These tests don’t measure [SmartScreen reputation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

### Microsoft Store

Microsoft [signs MSIX packages after certification](https://learn.microsoft.com/en-us/windows/apps/publish/get-started). You can prepare a submission without buying a certificate.

1. Reserve the app name in Partner Center. Copy the following values from **Product identity**.
2. On each target Windows architecture, install Node.js 26 and the Windows 11 SDK with MakeAppx.
3. Set these environment variables in PowerShell, replacing the sample values with your account’s exact values.

```powershell
$env:FOLIO_STORE_IDENTITY = 'Your.PackageName'
$env:FOLIO_STORE_PUBLISHER = 'CN=YourPublisherID'
$env:FOLIO_STORE_PUBLISHER_NAME = 'Your publisher display name'
$env:FOLIO_STORE_DISPLAY_NAME = 'Your reserved app name'
npm ci
npm run dist:store
```

The build packs and unpacks the MSIX, then checks the executable and app payload. The unsigned files in `release/store` are for submission only. Keep them out of GitHub downloads.

Run the [Store readiness checks](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist) before submitting. Explain `runFullTrust` during certification. Folio is an Electron desktop app that reads local files and starts the optional Codex CLI.

The manual release workflow uses a test identity for packaging checks. It never submits an app or uses a Store account.

## Linux

The DEB installs the app under `/opt/folio`. The separate tarball supports direct launch where user namespaces are available, or a system install under `/opt/folio-reader`.

The release tests check ownership, desktop entries, removal and a sandboxed renderer. They also verify that the archive installer rejects a damaged Chromium helper.
