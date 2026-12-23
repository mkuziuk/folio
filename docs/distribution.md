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

Check the latest published tag with `gh release view --json tagName --jq .tagName`. Fetch the tag and pin its version and full commit in [the upgrade tests](../tests/fixtures/updates/baseline.mjs). Keep earlier pins. The tests choose the newest pinned version older than the checkout.

Update the npm version and lockfile without tagging. Update the [Mac instructions](install.md#build-on-your-mac), README and [release notes](release.md). Push the reviewed release branch. On the maintainer’s Apple silicon Mac, use `nvm use` and start the [package and upgrade rehearsals](../scripts/rehearse-release.mjs) in separate terminals. Leave both running.

```sh
npm run release:rehearse
npm run release:upgrades
```

Windows and Linux start immediately on GitHub. Each command gives GitHub two minutes to assign its Mac job before preparing a local VM. It switches only after that VM claims the expected job and GitHub confirms the hosted Mac never ran. A running job or failed test cannot trigger the switch.

Set `RILLO_MAC_WAIT_SECONDS` to change the wait (0–840 seconds). Use `0` to skip the hosted Mac, for example `RILLO_MAC_WAIT_SECONDS=0 npm run release:rehearse`. Each local job uses its own VM. If all VM slots are busy, the command waits up to 15 minutes for one to open while keeping any hosted job in the queue. If no slot opens, it continues with the hosted Mac or reports the capacity limit in local-only mode.

If only the Mac packaging run failed, inspect the failure first. To retry it on the same branch and commit, use `npm run release:rehearse -- --windows-linux-run RUN_ID` with the number from the original `windows-linux` URL. This preserves the four running or completed builds and repeats all Mac tests. A code change requires a fresh rehearsal.

Wait for both commands to pass on Apple silicon and both x64 and Arm64 on Windows and Linux. Merge the reviewed PR with a merge commit. Verify that its second parent is the rehearsed commit and `git diff --exit-code HEAD^2 HEAD` is clean on the merge. Push the matching `vX.Y.Z` tag within two days. The tag can reuse all nine tested downloads on that merge or the exact rehearsed commit. A changed tree, missing package or expired rehearsal triggers a full native build.

The tag run checks the version, verifies the artifact digests and compares all nine SHA-256 checksums with the rehearsal. Any mismatch stops publication. Only a tag push creates [build attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) and publishes. To test reuse on a branch without publishing, run `gh workflow run release.yml --ref "$(git branch --show-current)" -f verify_rehearsal=true`. This check fails if there is no match.

### Prepare the Mac fallback

Use [Tart](https://tart.run/) and GitHub CLI signed in as the repository owner with [runner administration access](https://docs.github.com/en/rest/actions/self-hosted-runners#create-configuration-for-a-just-in-time-runner-for-a-repository). If Tart is outside your PATH, set `RILLO_TART` or `git config --local rillo.tart /absolute/path/to/tart`. Run `npm run release:rehearse -- --prepare-mac` once ahead of time to cache the large VM image and verified runner archive. This starts no jobs.

The [VM](../scripts/release-mac-vm.mjs) has a fresh desktop and Keychain. It runs one job for a single commit, either the package and installer tests or the upgrade from the previous release. The command removes the VM after the run. Only the GitHub-hosted [release workflow](../.github/workflows/release.yml) assembles the packages, checks both source commits and publishes from a tag. Never register a personal desktop as a runner for this public repository.

For a fully hosted rehearsal, run `gh workflow run release.yml --ref "$(git branch --show-current)"`. The local fallback runs only while its command is active. Tags can publish while your Mac is offline. Without a matching rehearsal they build all five targets on GitHub. Post-release checks stay hosted. When GitHub cannot assign a hosted Mac to a release, [capacity recovery](../.github/workflows/release-capacity.yml) retries that job up to twice while the ref still points to the same commit.

## In-app updates

The [updater](../src/main/updates/release.ts) matches the asset digest to GitHub’s signed subject and verifies the certificate, workflow, repository and owner IDs, release tag, event and hosted runner. Refresh the [trusted root](../src/main/updates/trusted_root.json) with [Sigstore’s TUF client](https://github.com/sigstore/sigstore-js/tree/main/packages/tuf) when keys rotate. Check a recorded attestation and a live release.

### Testing a public upgrade

Before tagging, `npm run release:upgrades` checks upgrades from the previous release and the Linux restart paths. For a fully hosted run, use the two branch commands below instead.

```sh
gh workflow run checks.yml --ref "$(git branch --show-current)" -f updates=true -f baseline=previous-to-checkout
gh workflow run checks.yml --ref "$(git branch --show-current)" -f updates=true -f baseline=linux-restart
```

After publication, verify the release assets and run both tagged checks from the released checkout.

```sh
tag="v$(node -p 'require("./package.json").version')"
gh workflow run checks.yml --ref "$tag" -f updates=true -f baseline=published
gh workflow run checks.yml --ref "$tag" -f updates=true -f baseline=candidate
```

Verify that updates from the previous release and a disposable candidate build restore the PDF, page, notes, editable strokes, chats, drafts and access settings.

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
