# Install Folio

[Mac](#macos) · [Windows](#windows) · [Linux](#linux) · [Downloads](https://github.com/mkuziuk/folio/releases/latest)

Reading and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` to sign in.

## macOS

**No Open Anyway button?** macOS can quarantine Folio when you copy it from a downloaded DMG. The Mac download lacks Apple notarization. You can build a separate copy on your Mac without approving the download.

### Build on your Mac

Use macOS 13.5 or later on Apple silicon or Intel. If you don’t have Apple’s Command Line Tools, run `xcode-select --install` in Terminal and finish Apple’s setup first.

1. Quit Folio. Paste both lines into Terminal.

   ```sh
   git clone --depth 1 --branch v1.2.2 https://github.com/mkuziuk/folio.git Folio-1.2.2 &&
   ./Folio-1.2.2/scripts/install-mac.sh
   ```

2. In Finder, press **Shift-Command-G**, enter `~/Applications` and press Return. Double-click **Folio** there. A blocked copy in `/Applications` can stay where it is.

The [installer](../scripts/install-mac.sh) verifies a temporary Node.js download, builds Folio and removes the temporary build folder. No Homebrew, global Node installation or administrator access is required for the build.

**Already installed in your home folder?** To replace that copy, quit Folio and run `./Folio-1.2.2/scripts/install-mac.sh --replace`. Your library stays separate. You can remove the cloned source folder after installation.

### Using a DMG

1. Check **About This Mac**. Choose **Apple silicon** for an M-series chip or **Intel** for an Intel processor.
2. [Verify the DMG](#verify-a-download), drag Folio into **Applications**, eject the image and open the installed copy.

macOS may offer an individual exception in **System Settings → Privacy & Security**. If it’s missing, use the [local build](#build-on-your-mac). See [Apple’s first-launch guidance](https://support.apple.com/en-us/102445).

If macOS reports damage or malware, stop. Keep Gatekeeper enabled and leave quarantine in place. On a managed Mac, follow your administrator’s policy.

## Verify a download

Compare the file’s SHA-256 with the matching line in **SHA256SUMS** on the same release. Stop if they differ.

| System | Command in the download folder |
| --- | --- |
| macOS | `shasum -a 256 Folio-macOS-arm64.dmg` |
| Windows PowerShell | `Get-FileHash .\Folio-Windows-x64-Setup.exe -Algorithm SHA256` |
| Linux | `sha256sum Folio-Linux-x64.deb` |

Substitute your file name. A matching checksum detects a damaged download.

For v1.2.1 and later, [GitHub CLI](https://cli.github.com/) can also verify which workflow built the file. Match the tag to the release you chose.

```sh
gh attestation verify Folio-macOS-arm64.dmg --repo mkuziuk/folio --signer-workflow mkuziuk/folio/.github/workflows/release.yml --source-ref refs/tags/v1.2.2
```

[Build provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) verifies the source and build. Apple and Microsoft make separate decisions about whether to allow an app to run.

## Windows

Check **Settings → System → About → System type**. Use **x64** for Intel or AMD and **Arm64** for an Arm processor.

- **Setup** installs for your account and adds a Start menu shortcut. Run the next installer to update.
- **ZIP** is portable. Choose **Extract All** and open `Folio\Folio.exe`. Keep the whole folder together.

**Both downloads are unsigned.** If [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) warns you, verify the download and its origin first.

On a personal PC, **More info** may offer **Run anyway**. Use it only if you trust this specific release.

[Smart App Control](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/smart-app-control) or your organization may block unsigned apps. The ZIP has the same restriction. Keep protection enabled and use an approved distribution on managed PCs.

## Linux

Run `uname -m`. Choose **x64** for `x86_64` or **Arm64** for `aarch64`. The examples use x64.

### Debian and Ubuntu

Use the **DEB**. APT installs dependencies, the desktop launcher and the Chromium sandbox helper.

Switching from the archive’s system install? Quit Folio and run `sudo /opt/folio-reader/uninstall.sh` first.

```sh
sudo apt install ./Folio-Linux-x64.deb
folio-reader
```

Install the next DEB to update. To remove the app, run `sudo apt remove folio-reader`.

### Other Linux desktops

The tarball requires a desktop with GTK 3, NSS and ALSA libraries. On systems with unprivileged user namespaces, extract it into an empty directory and run Folio as your usual user.

```sh
tar -xzf Folio-Linux-x64.tar.gz
./Folio/Folio
```

**If Chromium reports a sandbox error**, use the DEB where available. Otherwise, [verify the archive](#verify-a-download) before running its system installer (v1.2.1 or later).

```sh
sudo ./Folio/install.sh
folio-reader
```

This installs a root-owned copy in `/opt/folio-reader` and adds a desktop launcher. Only the installed Chromium helper gets special permissions.

Quit Folio and run `sudo /opt/folio-reader/uninstall.sh` before installing a newer archive. Your library stays in your home folder.

Run Folio as a regular user. Keep [Chromium sandboxing](https://www.electronjs.org/docs/latest/tutorial/sandbox) enabled.

## Keep your books and notes

Quit Folio before changing versions. Back up the entire [library folder](guide.md#keep-your-library), especially before switching install methods.
