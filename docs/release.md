**Rillo 1.11.0** lets you write on a tablet while you read, explore a textbook figure in Codex chat and pick up the same book on another computer.

- **[Tablet writing (preview)](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#write-on-a-tablet-preview).** Turn on **Settings → Tablet writing**, open a canvas note and choose **Write on tablet**. Scan the code, match the digits and write while the book stays open. Use trusted private Wi-Fi only. The tablet page loads over local HTTP.
- **[Interactive HTML in chat](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#explore-an-interactive-graph).** Select a figure and ask Codex for a graph with a slider. Change the angle of a pendulum, see how its period changes and reopen the graph from chat history. Full access can stay off.
- **[Library Sync](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#sync-across-computers).** Optionally sync books, reading positions, notes, drawings and chats through Koofr, WebDAV or a synced folder. Rillo encrypts the library on your computer. Save the recovery key outside the synced folder.
- **[Spoiler protection by book](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#ask-about-the-book).** By default, Codex can look up the visible and earlier pages. To let it look ahead, open **No spoilers** and turn off **Avoid spoilers** for that book. You can also copy a question or answer with its Markdown and LaTeX.

**Already using Rillo?** Open **Settings → Software Update** to install this release.

**Full access starts off for each book.** Enabling it lets Codex run commands, use the network and read, change or delete files. Only use it with material you trust. [How access works](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#what-gets-shared)

**Upgrading from Folio?** Folio’s updater checks for the old repository name. Quit Folio and [install Rillo once](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#update-rillo). On Mac, use the [replacement command](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#build-on-your-mac). The downloads keep their `Folio-` filenames. Future updates are available in **Settings → Software Update**.

**Mac releases require Apple silicon.** For a [local build](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#build-on-your-mac), you need Apple’s Command Line Tools.

**Ask Codex needs [Codex CLI](https://developers.openai.com/codex/cli/).** Install it and run `codex` once to sign in. Books, notes and highlights work without it.

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| Windows | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.tar.gz) |

- **Mac** — Open Rillo in Applications. An upgrade may keep the name `Folio.app` in Finder. If you use the [Apple silicon DMG](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-macOS-arm64.dmg), macOS may block the unnotarized download.
- **Windows** — Run Setup or extract the entire ZIP and open `Folio.exe`.
- **Linux** — Prefer the DEB on Debian and Ubuntu. For other desktops, see [archive installation](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#linux).

Windows builds are unsigned. [Verify your file](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#verify-a-download) before opening it.

[SHA-256 checksums](https://github.com/mkuziuk/rillo/releases/latest/download/SHA256SUMS) · [Reading guide](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md) · [Report a problem](https://github.com/mkuziuk/rillo/issues)
