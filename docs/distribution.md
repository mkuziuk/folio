# Distributing Rillo

For regular installs, see the [installation guide](install.md).

The [release workflow](../.github/workflows/release.yml) tests macOS on Apple silicon, plus Windows and Linux on both x64 and Arm64. A manual run builds without publishing. A matching version tag also publishes checksums and [GitHub build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

## Build from source

Build on the target OS and CPU with Node.js 26 and npm. Run `nvm install` for the pinned version, then `npm ci`. Start the checkout with `npm start` or use `npm run dev` for live changes. Both open a visible window.

To build and test a distribution, use the same checkout.

```sh
npm test
npm run dist
npm run test:package
```

Packages go to `release/files`. macOS requires Apple silicon, Arm64 Node.js and Xcode Command Line Tools. Windows uses Inno Setup 6. Linux uses `dpkg-deb` and GNU tar. Use `xvfb-run -a npm run test:package` on a headless Linux machine.

The package tests run offscreen with a temporary library and a simulated Codex CLI. The full `npm run test:e2e` suite requires macOS tools. On macOS or Linux, `node tests/fixtures/cli-access.mjs "$(command -v codex)"` checks the installed CLI with a temporary home and a local test endpoint.

- `FOLIO_USER_DATA` sets the library directory. `FOLIO_CODEX` sets the absolute path to the CLI.
- The [Rest illustration](../resources/icon/Rest.png) is the source for every launcher size. Run `node scripts/icon-art.mjs` to refresh the smaller in-app tile after changing it.
- Run the [release workflow](https://github.com/mkuziuk/rillo/actions/workflows/release.yml) manually to test all five targets. To publish, update the npm version, [Mac install instructions](install.md#build-on-your-mac) and [release notes](release.md), then push the matching `vX.Y.Z` tag.

### Compatibility with Folio

Folio through 1.9.1 pins the old repository name in release signatures. The first Rillo install is manual. [Release verification](../src/main/updates/release.ts) matches the original identity through 1.9.1 and `mkuziuk/rillo` for later versions. The repository and owner IDs stay the same.

Keep the existing `Folio Reader` profile, `Folio.sqlite3`, app identifiers, URL scheme and release asset names. Existing clients use those names to find books, install updates and reopen their data. A fresh Mac install uses `Rillo.app`. The update helper also accepts a previous `Folio.app` and replaces it at the same path. Windows and Linux keep their executable names and install locations for existing shortcuts and file associations.

## In-app updates

The updater checks the public latest release and queries GitHub’s attestations for the matching asset digest. It verifies the Sigstore certificate, workflow identity, repository and owner IDs, release tag, event, hosted runner and signed subject before offering code.

The [trusted root](../src/main/updates/trusted_root.json) is a snapshot of Sigstore’s public `trusted_root.json` verified through its TUF client on 18 December 2026. Refresh it with [Sigstore’s TUF client](https://github.com/sigstore/sigstore-js/tree/main/packages/tuf) when keys rotate. Check both the recorded attestation and a live release before publishing.

On Mac, Rillo checks out the attested commit and builds locally. The helper comes from the incoming release. It moves the verified bundle onto the destination volume before telling the old app to clean up.

The helper waits for a normal quit, swaps the bundles atomically and starts the installed app through Launch Services. The new reader confirms its process ID and version after loading the library. If it exits before then, the helper restores and reopens the previous copy. If the reader is still running after a minute, the helper leaves it alone and retains the previous bundle in the hidden `.folio-install-…` folder next to the app.

The release tests exercise a successful restart and a signed test process that exits during startup. Both tests require a new process with the same test database open and check the saved PDF, page, note, chat and image.

### Testing a public upgrade

For the 1.10.0 transition, [Checks](../.github/workflows/checks.yml) installs the pinned Folio 1.9.1 baseline and seeds a disposable library. Each runner checks the PDF, page number, notes, editable canvas, chat and draft after installation.

- Before publishing, run `gh workflow run checks.yml --ref <release-branch> -f updates=true -f baseline=previous-to-checkout`. This replaces Folio with the checkout’s packages. The Mac uses `scripts/install-mac.sh --replace`.
- After publishing, run `gh workflow run checks.yml --ref v1.10.0 -f updates=true -f baseline=published`. Each runner verifies the new release against the exact tagged commit, upgrades the existing installation and checks that Rillo reports the current version.
- To test the in-app updater, run `gh workflow run checks.yml --ref v1.10.0 -f updates=true -f baseline=candidate`. The runners give a disposable Rillo build an older version number so it can discover the signed public release and perform the normal update. The Mac also checks the automatic restart through Launch Services.

For the next release, pin the 1.10.0 tag and commit as the baseline and change its attestation repository and workflow to `mkuziuk/rillo`. The one-time manual installation checks apply to the 1.9.1 baseline only.

On Windows the test captures the shell handoff and checks that Rillo quits. A separate step verifies the path, SHA-256 and Internet zone marker again before running the downloaded EXE in unattended mode. Interactive Windows security prompts require a separate manual check. On Linux a temporary file association records which DEB the desktop received, then APT installs that file. Portable upgrades verify the revealed path, extract the archive to a clean directory and reopen the saved library.

## macOS

The current DMG uses an ad hoc app signature. A browser can quarantine it, and macOS may block the copied app without offering an exception.

The [local installer](../scripts/install-mac.sh) builds the checked-out Git revision in a temporary directory. When updating Node.js, verify the pinned macOS Arm64 archive hash against the [Node.js release checksums](https://nodejs.org/dist/).

The Mac release tests mark a disposable DMG as quarantined, verify that the copied app inherits the marker and check that the installer refuses that copy. They then replace a blocked test installation with a fresh build and launch it through Launch Services.

For distribution with Apple’s approval, use a [Developer ID Application certificate](https://developer.apple.com/macos/distribution/), sign the app and nested executables with the hardened runtime, then [notarize and staple the distribution](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/).

Test a fresh browser download on a separate Mac. Check the copied bundle with `syspolicy_check distribution /Applications/Rillo.app` on macOS 14 or later. A passing `codesign --verify` alone doesn’t establish Gatekeeper approval.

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

Run the [Store readiness checks](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist) before submitting. Explain `runFullTrust` during certification. Rillo is an Electron desktop app that reads local files and starts the optional Codex CLI.

The manual release workflow uses a test identity for packaging checks. It never submits an app or uses a Store account.

## Linux

The DEB installs the app under `/opt/folio`. The separate tarball supports direct launch where user namespaces are available, or a system install under `/opt/folio-reader`.

The release tests check ownership, desktop entries, removal and a sandboxed renderer. They also verify that the archive installer rejects a damaged Chromium helper.
