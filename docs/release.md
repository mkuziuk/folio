**Folio 1.6.0 opens large EPUBs faster.** Start reading or return to your place with less waiting, including in books with hundreds of chapters.

- Scroll over a formula in Markdown or a Codex reply to keep moving through the page or conversation. Wide equations still scroll sideways.
- Click **Full access** beside **+** to toggle it immediately. New chats in the same book keep the current chat’s access setting, model, reasoning level, speed and current-page choice. Earlier conversations keep their own settings.
- Use **Search book** at the top to find a passage. The **+** menu focuses on adding references. Whole-page images are available under **Add pages…**.

**Full access starts off for each book.** Enabling it lets Codex run commands, use the network and read, change or delete files. Only use it with material you trust. [How access works](https://github.com/mkuziuk/folio/blob/main/docs/guide.md#what-gets-shared)

**Mac releases now require Apple silicon.** From Folio 1.3.0 or later, choose **Settings → Check for Updates → Prepare Update → Install and Restart**. For a first installation, [build locally](https://github.com/mkuziuk/folio/blob/main/docs/install.md#build-on-your-mac) with Apple’s Command Line Tools. Quit Folio and add `--replace` if you’re upgrading from 1.2.

**Ask Codex needs [Codex CLI](https://developers.openai.com/codex/cli/).** Install it and run `codex` once to sign in. Books, notes and highlights work without it.

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| Windows | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |

- **Mac** — Open Folio in Applications. If you use the [Apple silicon DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg), macOS may block the unnotarized download.
- **Windows** — Run Setup or extract the entire ZIP and open `Folio.exe`.
- **Linux** — Prefer the DEB on Debian and Ubuntu. For other desktops, see [archive installation](https://github.com/mkuziuk/folio/blob/main/docs/install.md#linux).

Windows builds are unsigned. [Verify your file](https://github.com/mkuziuk/folio/blob/main/docs/install.md#verify-a-download) before opening it.

[SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS) · [Reading guide](https://github.com/mkuziuk/folio/blob/main/docs/guide.md) · [Report a problem](https://github.com/mkuziuk/folio/issues)
