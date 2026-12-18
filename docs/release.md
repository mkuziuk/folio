**Folio 1.5.0 remembers your place.** The library returns to your last folder or filter. Reopening a book restores its chat panel and selected conversation. Drafts, model, reasoning level, speed and current-page sharing follow each chat.

**Put notes on the right words.** Select a heading and ask “Move the note you just saved to this selection.” Codex can attach editable notes to text, headings, areas, images or pages. Moving a note keeps its wording and avoids a duplicate.

**Bring a document into chat.** Paste a screenshot, drop files over the chat, or choose **+ → Attach files…**. Compare PDF pages, Word text and Markdown without adding a book or enabling Full access.

**Full access is now a single click.** New chats start with it off. Choosing **+ → Enable full access** immediately lets Codex run commands, use the network, and read, change or delete files. That conversation remembers the choice after restart. Choose **Full access → Turn off full access** to revoke it. Use **+ → Connect folder…** for read-only access. [How access works](https://github.com/mkuziuk/folio/blob/main/docs/guide.md#what-gets-shared)

**Updating on Mac from 1.3.0 or later?** Go to **Settings → Check for Updates**, choose **Prepare Update**, then **Install and Restart**. [How to update](https://github.com/mkuziuk/folio/blob/main/docs/install.md#update-folio)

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
