# Distributing Rillo

For desktop downloads, see [Install Rillo](install.md).

## Build from source

Build on the target OS and CPU. Use Node.js 26 and npm. Run `nvm install` for the pinned version.

```sh
npm ci
npm test
npm run dist
npm run test:package
```

Find packages in `release/files`. Use Arm64 Node.js and Xcode Command Line Tools on Apple silicon, Inno Setup 6 on Windows, or `dpkg-deb` and GNU tar on Linux. For headless Linux, run `xvfb-run -a -s '-noreset -screen 0 1600x1200x24' npm run test:package`.

Package tests use an offscreen window, temporary library and simulated Codex CLI. The full `npm run test:e2e` suite requires macOS tools. `npm start` and `npm run dev` open visible windows. Set `RILLO_USER_DATA` to isolate the library and `RILLO_CODEX` to select a CLI by absolute path.

Run `node scripts/icon-art.mjs` after changing the [launcher artwork](../resources/icon/Rest.png).

## Releases

Update the npm version, [Mac instructions](install.md#build-on-your-mac), README, [release notes](release.md) and upgrade baseline. Push the release branch. Start the [release rehearsal](../.github/workflows/release.yml) alongside the two pre-tag upgrade checks below.

```sh
gh workflow run release.yml --ref "$(git branch --show-current)"
```

Wait for the rehearsal to pass on Apple silicon and both x64 and Arm64 on Windows and Linux. Merge the reviewed PR and push the matching `vX.Y.Z` tag. The tag can reuse all nine tested downloads for up to two days when it points to the rehearsed commit or a merge whose second parent is that commit and whose Git tree is identical. A changed tree, missing package or expired rehearsal triggers a full native build.

The tag run checks the version, verifies the artifact digests and compares all nine SHA-256 checksums with the rehearsal. Any mismatch stops publication. Only a tag push creates [build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) and publishes. To test reuse on a branch without publishing, run `gh workflow run release.yml --ref "$(git branch --show-current)" -f verify_rehearsal=true`. This check fails if there is no match.

If GitHub cannot assign a Mac, [capacity recovery](../.github/workflows/release-capacity.yml) retries that job up to twice while the ref still points to the same commit. A test failure or canceled workflow requires review.

## In-app updates

The [updater](../src/main/updates/release.ts) matches the asset digest to GitHub’s signed subject and verifies the certificate, workflow, repository and owner IDs, release tag, event and hosted runner. Refresh the [trusted root](../src/main/updates/trusted_root.json) with [Sigstore’s TUF client](https://github.com/sigstore/sigstore-js/tree/main/packages/tuf) when keys rotate. Check a recorded attestation and a live release.

### Testing a public upgrade

Pin the previous version and commit in [Checks](../.github/workflows/checks.yml). Run the branch checks before tagging and both tagged checks after publication.

```sh
gh workflow run checks.yml --ref "$(git branch --show-current)" -f updates=true -f baseline=previous-to-checkout
gh workflow run checks.yml --ref "$(git branch --show-current)" -f updates=true -f baseline=linux-restart
gh workflow run checks.yml --ref v1.11.4 -f updates=true -f baseline=published
gh workflow run checks.yml --ref v1.11.4 -f updates=true -f baseline=candidate
```

Test library restoration from 1.11.3 against the checkout. After publication, exercise the in-app updater from 1.11.3 and a disposable candidate build. Check the PDF, page, notes, editable strokes, chats, drafts and access settings.

## macOS

The DMG uses an ad hoc signature. Test quarantine and a fresh [local build](../scripts/install-mac.sh). Verify any new Node.js archive hash against [Node checksums](https://nodejs.org/dist/).

The updater builds the attested commit, waits for exit, swaps bundles atomically and restarts through Launch Services. Test startup confirmation and rollback with the same database.

For Apple distribution, sign nested executables and the app with [Developer ID](https://developer.apple.com/macos/distribution/) and hardened runtime. [Notarize and staple](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/), then test a browser download on a separate Mac.

## Windows

Setup and ZIP are unsigned. Check installation, removal, the shell handoff, SHA-256 and Internet zone marker. Test SmartScreen separately.

### Microsoft Store

Reserve the name in Partner Center. On each architecture, install the Windows 11 SDK with MakeAppx and enter **Product identity** values in PowerShell.

```powershell
$env:RILLO_STORE_IDENTITY = 'Your.PackageName'
$env:RILLO_STORE_PUBLISHER = 'CN=YourPublisherID'
$env:RILLO_STORE_PUBLISHER_NAME = 'Your publisher display name'
$env:RILLO_STORE_DISPLAY_NAME = 'Your reserved app name'
npm ci
npm run dist:store
```

Use `release/store` only for [Store submission](https://learn.microsoft.com/en-us/windows/apps/publish/store-readiness-checklist). Explain that `runFullTrust` enables local file access and launching Codex CLI. CI tests packaging with a disposable identity.

## Linux

DEB installs under `/opt/rillo`. The archive runs directly with user namespaces or installs under `/opt/rillo-reader`. The restart test checks both installers and portable updates. Hosted runners substitute sudo for desktop authorization. Verify ownership, window icons, sandboxing, rejection of damaged helpers and removal.
