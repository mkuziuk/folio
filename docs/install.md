# Install Rillo

[Mac](#macos) · [Windows](#windows) · [Linux](#linux) · [Updates](#update-rillo) · [Downloads](https://github.com/mkuziuk/rillo/releases/latest)

Reading and notes work offline. For chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` to sign in.

[Rillo 1.10.0](https://github.com/mkuziuk/rillo/releases/tag/v1.10.0) is the first release under the new name. The downloads keep their `Folio-` filenames so existing links still work.

<a id="update-folio"></a>

## Update Rillo

**Coming from Folio?** Quit Folio and install Rillo once using the [Mac](#build-on-your-mac), [Windows](#windows) or [Linux](#linux) steps below. Folio through 1.9.1 expects the original repository name in release signatures and cannot verify the renamed repository. Rillo opens your existing [library](guide.md#keep-your-library) and can check for future updates.

Daily checks for Rillo and Codex CLI are on by default. Rillo remembers your choice. When an update is available, you’ll see a notice and an arrow by Settings in the library sidebar and reader toolbar.

Click the arrow, or go to **Settings → Software Update** to check manually or turn off **Check automatically**. Rillo checks only while open. You choose when to download and install.

- **Mac with Apple silicon** — Choose **Prepare Update**. Keep reading while Rillo builds on your Mac. Save any open note, then choose **Install and Restart**.
- **Windows Setup** — Choose **Download Update**, then **Open Setup and Quit**. Complete the installer and reopen Rillo.
- **Debian or Ubuntu** — Choose **Download Update**, then **Open Installer**. Finish in your package manager and reopen Rillo. If your desktop has no DEB installer, choose **Show in Folder**, quit Rillo and run the [APT command](#debian-and-ubuntu) in that folder.
- **Portable ZIP or tar.gz** — Choose **Download Update**, then **Show in Folder**. Quit Rillo and extract into a fresh folder. For an archive installed under `/opt/folio-reader`, follow the [system installation steps](#other-linux-desktops).

**Codex CLI** — Finish other Codex work first. Choose **Update Codex CLI** to run [`codex update`](https://developers.openai.com/codex/cli/reference/#codex-update). It may restart the Codex background server. Rillo blocks the update during an active reply. After updating, it checks the installed version again and reconnects chat. For a CLI bundled with another app or without a built-in updater, use its original installer.

Rillo verifies GitHub’s signed build record before offering an update. It checks the source commit on Mac and the downloaded file’s SHA-256 on Windows and Linux.

Update checks contact GitHub for Rillo and the public npm registry for Codex CLI when installed. They don’t send your books, notes, chats or sign-in details.

## macOS

**No Open Anyway button?** macOS can quarantine the unnotarized DMG. Eject it and build locally. If you already copied the app into Applications, see the replacement instructions below.

### Build on your Mac

Use macOS 13.5 or later on an Apple silicon Mac. If you don’t have Apple’s Command Line Tools, run `xcode-select --install` in Terminal and finish Apple’s setup first.

1. Quit Folio or Rillo. Download the source for 1.10.0 in Terminal.

   ```sh
   git clone --depth 1 --branch v1.10.0 https://github.com/mkuziuk/rillo.git Rillo-1.10.0
   ```

2. Choose one command.

   **Upgrading from Folio or replacing a blocked copy**

   ```sh
   ./Rillo-1.10.0/scripts/install-mac.sh --replace
   ```

   **First installation**

   ```sh
   ./Rillo-1.10.0/scripts/install-mac.sh
   ```

3. Open the reader in **Applications**. A new copy is named **Rillo.app**. An upgrade keeps the old location, which can still be **Folio.app** in Finder. If the shared folder isn’t writable, new installs go to `~/Applications`. Press **Shift-Command-G** in Finder to go there.

The [installer](../scripts/install-mac.sh) verifies a temporary Node.js download and removes the build folder afterward. You can remove the cloned source folder after installation. To build a development checkout with Node.js 26 already installed, see [Build from source](distribution.md#build-from-source).

**More than one copy?** In Spotlight, select a result and press **Command-Return** to see its location. Check both Applications folders and eject any mounted disk image for the reader. Keep the copy you intend to use. Back up the [library](guide.md#keep-your-library) before changing versions.

### Using a DMG

1. Check for an Apple chip under **About This Mac**. Download the [Apple silicon DMG](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-macOS-arm64.dmg).
2. For a first installation, [verify the DMG](#verify-a-download), drag the app into **Applications**, eject the image and open the installed copy. If you have **Folio.app**, use [the replacement command](#build-on-your-mac) to avoid installing a second copy.

macOS may offer an individual exception in **System Settings → Privacy & Security**. If it’s missing, use the [local build](#build-on-your-mac). See [Apple’s first-launch guidance](https://support.apple.com/en-us/102445).

If macOS reports damage or malware, stop. Keep Gatekeeper enabled and leave quarantine in place. On a managed Mac, follow your administrator’s policy.

## Verify a download

Compare the file’s SHA-256 with the matching line in [**SHA256SUMS**](https://github.com/mkuziuk/rillo/releases/latest/download/SHA256SUMS) on the same release. Stop if they differ.

| System | Command in the download folder |
| --- | --- |
| macOS | `shasum -a 256 Folio-macOS-arm64.dmg` |
| Windows PowerShell | `Get-FileHash .\Folio-Windows-x64-Setup.exe -Algorithm SHA256` |
| Linux | `sha256sum Folio-Linux-x64.deb` |

Substitute your file name. A matching checksum detects a damaged download.

[GitHub CLI](https://cli.github.com/) can also verify which workflow built the file. For Rillo 1.10.0, use the following command.

```sh
gh attestation verify Folio-macOS-arm64.dmg --repo mkuziuk/rillo --signer-workflow mkuziuk/rillo/.github/workflows/release.yml --source-ref refs/tags/v1.10.0
```

For **Folio 1.9.1**, the signed record uses the old repository name.

```sh
gh attestation verify Folio-macOS-arm64.dmg --repo mkuziuk/folio --signer-workflow mkuziuk/folio/.github/workflows/release.yml --source-ref refs/tags/v1.9.1
```

[Build provenance](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) verifies the source and build. Apple and Microsoft make separate decisions about whether to allow an app to run.

## Windows

Check **Settings → System → About → System type**. Use **x64** for Intel or AMD and **Arm64** for an Arm processor.

| Download | Intel or AMD | Arm64 |
| --- | --- | --- |
| Setup | [x64 installer](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64-Setup.exe) | [Arm64 installer](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64-Setup.exe) |
| Portable ZIP | [x64 ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64.zip) | [Arm64 ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64.zip) |

- **Setup** installs for your account and adds a Start menu shortcut. Open Setup from [Software Update](#update-rillo) for future versions.
- **ZIP** is portable. Choose **Extract All** and open `Folio\Folio.exe`. Keep the whole folder together.

**Both downloads are unsigned.** If [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) warns you, verify the download and its origin first.

On a personal PC, **More info** may offer **Run anyway**. Use it only if you trust this specific release.

[Smart App Control](https://learn.microsoft.com/en-us/windows/security/application-security/application-control/smart-app-control) or your organization may block unsigned apps. The ZIP has the same restriction. Keep protection enabled and use an approved distribution on managed PCs.

## Linux

Run `uname -m`. Choose **x64** for `x86_64` or **Arm64** for `aarch64`. The examples use x64.

| Download | Intel or AMD | Arm64 |
| --- | --- | --- |
| Debian and Ubuntu | [x64 DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.deb) | [Arm64 DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.deb) |
| Other desktops | [x64 archive](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.tar.gz) | [Arm64 archive](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.tar.gz) |

### Debian and Ubuntu

Use the **DEB**. APT installs dependencies, the desktop launcher and the Chromium sandbox helper.

Switching from the archive’s system install? Quit Rillo and run `sudo /opt/folio-reader/uninstall.sh` first.

```sh
sudo apt install ./Folio-Linux-x64.deb
folio-reader
```

Use [Software Update](#update-rillo) for the next DEB. To remove the app, run `sudo apt remove folio-reader`.

### Other Linux desktops

The tarball requires a desktop with GTK 3, NSS and ALSA libraries. On systems with unprivileged user namespaces, extract it into an empty directory and run Rillo as your usual user.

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

Quit Rillo and run `sudo /opt/folio-reader/uninstall.sh` before installing a newer archive. Your library stays in your home folder.

Run Rillo as a regular user. Keep [Chromium sandboxing](https://www.electronjs.org/docs/latest/tutorial/sandbox) enabled.

## Keep your books and notes

Quit Rillo before changing versions. Back up the entire [library folder](guide.md#keep-your-library), especially before switching install methods.
