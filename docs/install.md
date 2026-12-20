# Install Folio

[Mac](#macos) · [Windows](#windows) · [Linux](#linux) · [Updates](#update-folio) · [Downloads](https://github.com/mkuziuk/folio/releases/latest)

Reading and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` to sign in.

## Update Folio

Daily checks for Folio and Codex CLI are on by default. Folio remembers your choice. When an update is available, a notice appears and an arrow stays beside Settings in the library and reader.

Click the arrow, or go to **Settings → Software Update** to check manually or turn off **Check automatically**. Folio checks only while open. You choose when to download and install.

- **Mac with Apple silicon** — Choose **Prepare Update**. Keep reading while Folio builds on your Mac. Save any open note, then choose **Install and Restart**.
- **Windows Setup** — Choose **Download Update**, then **Open Setup and Quit**. Complete the installer and reopen Folio.
- **Debian or Ubuntu** — Choose **Download Update**, then **Open Installer**. Finish in your package manager and reopen Folio. If your desktop has no DEB installer, choose **Show in Folder**, quit Folio and run the [APT command](#debian-and-ubuntu) in that folder.
- **Portable ZIP or tar.gz** — Choose **Download Update**, then **Show in Folder**. Quit Folio and extract into a fresh folder. For an archive installed under `/opt/folio-reader`, follow the [system installation steps](#other-linux-desktops).

**Codex CLI** — Finish other Codex work first. Choose **Update Codex CLI** to run [`codex update`](https://developers.openai.com/codex/cli/reference/#codex-update). It may restart the Codex background server. Folio blocks the update during an active reply. After updating, it checks the installed version again and reconnects chat. For a CLI bundled with another app or without a built-in updater, use its original installer.

Folio verifies GitHub’s signed build record before offering an update. It checks the source commit on Mac and the downloaded file’s SHA-256 on Windows and Linux.

Update checks contact GitHub for Folio and the public npm registry for Codex CLI when installed. They don’t send your books, notes, chats or sign-in details.

## macOS

**No Open Anyway button?** macOS can quarantine the unnotarized DMG. Eject it and build Folio locally. If you already copied Folio into Applications, add `--replace` to the second line below.

### Build on your Mac

Use macOS 13.5 or later on an Apple silicon Mac. If you don’t have Apple’s Command Line Tools, run `xcode-select --install` in Terminal and finish Apple’s setup first.

1. Quit Folio. Paste both lines into Terminal.

   ```sh
   git clone --depth 1 --branch v1.9.0 https://github.com/mkuziuk/folio.git Folio-1.9.0 &&
   ./Folio-1.9.0/scripts/install-mac.sh
   ```

2. Open **Folio** in **Applications**. If the shared folder isn’t writable, the installer uses `~/Applications`. Press **Shift-Command-G** in Finder to go there.

The [installer](../scripts/install-mac.sh) verifies a temporary Node.js download and removes the build folder afterward. No Homebrew or global Node installation is needed.

**Already installed?** Quit Folio and run `./Folio-1.9.0/scripts/install-mac.sh --replace` after cloning. It updates the existing copy in either Applications folder. You can remove the cloned source folder afterward.

**More than one Folio icon?** In Spotlight, select a result and press **Command-Return** to see its location. Check both Applications folders and eject any mounted Folio disk image. Keep the copy you intend to use. Back up the [library](guide.md#keep-your-library) before changing versions.

### Using a DMG

1. Check for an Apple chip under **About This Mac**. Download the [Apple silicon DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg).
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

[GitHub CLI](https://cli.github.com/) can also verify which workflow built the file. Match the tag to the release you chose.

```sh
gh attestation verify Folio-macOS-arm64.dmg --repo mkuziuk/folio --signer-workflow mkuziuk/folio/.github/workflows/release.yml --source-ref refs/tags/v1.9.0
```

[Build provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) verifies the source and build. Apple and Microsoft make separate decisions about whether to allow an app to run.

## Windows

Check **Settings → System → About → System type**. Use **x64** for Intel or AMD and **Arm64** for an Arm processor.

- **Setup** installs for your account and adds a Start menu shortcut. Open Setup from [Software Update](#update-folio) for future versions.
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

Use [Software Update](#update-folio) for the next DEB. To remove the app, run `sudo apt remove folio-reader`.

### Other Linux desktops

The tarball requires a desktop with GTK 3, NSS and ALSA libraries. On systems with unprivileged user namespaces, extract it into an empty directory and run Folio as your usual user.

```sh
tar -xzf Folio-Linux-x64.tar.gz
./Folio/Folio
```

**If Chromium reports a sandbox error**, use the DEB where available. Otherwise, [verify the archive](#verify-a-download) before running its system installer.

```sh
sudo ./Folio/install.sh
folio-reader
```

This installs a root-owned copy in `/opt/folio-reader` and adds a desktop launcher. Only the installed Chromium helper gets special permissions.

Quit Folio and run `sudo /opt/folio-reader/uninstall.sh` before installing a newer archive. Your library stays in your home folder.

Run Folio as a regular user. Keep [Chromium sandboxing](https://www.electronjs.org/docs/latest/tutorial/sandbox) enabled.

## Keep your books and notes

Quit Folio before changing versions. Back up the entire [library folder](guide.md#keep-your-library), especially before switching install methods.
