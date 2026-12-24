# Install Rillo

[Mac](#macos) · [Windows](#windows) · [Linux](#linux) · [Downloads](https://github.com/mkuziuk/rillo/releases/latest)

Books and notes work offline. To use chat, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` to sign in.

## Update Rillo

**Upgrading from 1.11.4 or earlier on Mac with Library Sync?** Save your recovery key in **Settings → Manage Sync → Show Recovery Key** before updating. Then [reconnect to the same folder or account](guide.md#add-another-computer) and check your sync schedule.

Open **Settings → Software Update** or click the arrow beside Settings. Rillo checks GitHub and the public npm registry daily while open. You can turn off **Check automatically**. Books, notes, chats and credentials stay out of these requests.

- **Mac and Linux** — Choose **Prepare Update** while you read. Save your work, then choose **Install and Restart**. Approve the Linux system prompt if it appears. Rillo reopens with your library.
- **Windows** — Choose **Download Update → Open Setup and Quit**. For the portable ZIP, choose **Show in Folder**.

## macOS

### Build on your Mac

Use an Apple silicon Mac with macOS 13.5 or later. If needed, run `xcode-select --install` in Terminal and finish installing Apple’s Command Line Tools.

```sh
git clone --depth 1 --branch v1.13.0 https://github.com/mkuziuk/rillo.git Rillo-1.13.0
./Rillo-1.13.0/scripts/install-mac.sh
```

Open Rillo in **Applications** or `~/Applications`. The [installer](../scripts/install-mac.sh) verifies a temporary Node.js download and removes its build files. You can delete the clone. Developers can also [build from source](distribution.md#build-from-source).

### Using a DMG

[Verify](#verify-a-download) the [Apple silicon DMG](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-macOS-arm64.dmg), drag Rillo into Applications and eject the image. macOS may block this unnotarized download. If so, use the [local build](#build-on-your-mac). If macOS reports damage or malware, stop. Keep Gatekeeper enabled and follow [Apple’s guidance](https://support.apple.com/en-us/102445).

## Windows

Check **Settings → System → About → System type**. Intel and AMD use x64.

| Download | x64 | Arm64 |
| --- | --- | --- |
| Setup | [Installer](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-x64-Setup.exe) | [Installer](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-arm64-Setup.exe) |
| Portable | [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-x64.zip) | [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-arm64.zip) |

**Setup** installs for your account and adds a Start menu shortcut. For **ZIP**, choose **Extract All** and open `Rillo\Rillo.exe`. Keep the folder together.

Both downloads are unsigned. [Verify your file](#verify-a-download) before running it. [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation), Smart App Control or your organization may block it. Keep protections enabled.

## Linux

Run `uname -m`. Use the x64 commands below for `x86_64`. For `aarch64`, substitute `arm64`.

### Debian and Ubuntu

Download the DEB for [x64](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-x64.deb) or [Arm64](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-arm64.deb). APT installs dependencies, a launcher and the sandbox helper.

```sh
sudo apt install ./Rillo-Linux-x64.deb
rillo-reader
```

Remove with `sudo apt remove rillo-reader`.

### Other Linux desktops

Download the archive for [x64](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-x64.tar.gz) or [Arm64](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-arm64.tar.gz). With GTK 3, NSS, ALSA and unprivileged user namespaces available, run as your usual user.

```sh
tar -xzf Rillo-Linux-x64.tar.gz
./Rillo/Rillo
```

If Chromium reports a sandbox error, use the DEB or [verify the archive](#verify-a-download) and run `sudo ./Rillo/install.sh`. Start `rillo-reader` as a regular user. Keep sandboxing enabled. To remove the system copy before switching formats, quit and run `sudo /opt/rillo-reader/uninstall.sh`.

## Verify a download

In your download folder, substitute the filename and compare the result with [SHA256SUMS](https://github.com/mkuziuk/rillo/releases/latest/download/SHA256SUMS) from the same release. Stop if they differ.

| System | Command |
| --- | --- |
| macOS | `shasum -a 256 Rillo-macOS-arm64.dmg` |
| Windows PowerShell | `Get-FileHash .\Rillo-Windows-x64-Setup.exe -Algorithm SHA256` |
| Linux | `sha256sum Rillo-Linux-x64.deb` |

[GitHub CLI](https://cli.github.com/) can verify the build’s origin too.

```sh
gh attestation verify Rillo-macOS-arm64.dmg --repo mkuziuk/rillo --signer-workflow mkuziuk/rillo/.github/workflows/release.yml --source-ref refs/tags/v1.13.0
```

## Keep your books and notes

Quit Rillo and [back up your library](guide.md#keep-your-library) before changing installation methods.
