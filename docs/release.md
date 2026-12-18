**Folio 1.4.0 adds two ways to work with local files.** Use **+ → Connect folder…** to compare a passage with a lecture PDF, text or Markdown file. Or open **Book access → Enable full access…** to let Codex run commands, write notes and make a revised edition. Full access is off by default. It allows commands to read, change or delete files and use the network until you turn it off, change chats or leave the book. [How access works](https://github.com/mkuziuk/folio/blob/main/docs/guide.md#what-gets-shared)

**Mac updates now wait for the reader to reopen.** If you use 1.3.0, go to **Settings → Check for Updates**, choose **Prepare Update**, then **Install and Restart**. The fix travels with the new installer. Folio keeps the previous copy until the new reader opens your library and restores it if startup fails and the reader exits. [How to update](https://github.com/mkuziuk/folio/blob/main/docs/install.md#update-folio)

**On Mac**, [build locally](https://github.com/mkuziuk/folio/blob/main/docs/install.md#build-on-your-mac) with Apple’s Command Line Tools. Quit Folio and add `--replace` if you’re upgrading from 1.2.

**Ask Codex needs [Codex CLI](https://developers.openai.com/codex/cli/).** Install it and run `codex` once to sign in. Books, notes and highlights work without it.

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| macOS 13+ (unnotarized) | [Intel DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-x64.dmg) | [Apple silicon DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg) |
| Windows | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |

- **Mac** — Open Folio in Applications. The installer uses `~/Applications` if needed.
- **Windows** — Run Setup or extract the entire ZIP and open `Folio.exe`.
- **Linux** — Prefer the DEB on Debian and Ubuntu. For other desktops, see [archive installation](https://github.com/mkuziuk/folio/blob/main/docs/install.md#linux).

The Mac download is unnotarized. Windows builds are unsigned. [Verify your file](https://github.com/mkuziuk/folio/blob/main/docs/install.md#verify-a-download) before opening it.

[SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS) · [Reading guide](https://github.com/mkuziuk/folio/blob/main/docs/guide.md) · [Report a problem](https://github.com/mkuziuk/folio/issues)
