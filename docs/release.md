**Folio 1.4.1 lets Codex edit the open book in place.** Choose **+ → Enable full access…** and ask to update this document. The book refreshes in the same chat and keeps its notes, title and shelf location. Use **Undo edit** to restore the previous version, or ask for a separate copy to keep both. If you already saved a revision in 1.4.0, ask Codex to apply it in place from the original chat.

**Selected passages work with Avoid spoilers.** You can ask about exactly what you highlighted, even across a page break. Later lookups stay restricted. Replies now appear in blocks as Codex writes, keeping math and code together.

**Full access** allows commands to read, change or delete files and use the network until you turn it off, change chats or leave the book. Use **+ → Connect folder…** for read-only references. [How access works](https://github.com/mkuziuk/folio/blob/main/docs/guide.md#what-gets-shared)

**Updating on Mac from 1.3.0 or 1.4.0?** Go to **Settings → Check for Updates**, choose **Prepare Update**, then **Install and Restart**. [How to update](https://github.com/mkuziuk/folio/blob/main/docs/install.md#update-folio)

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
