**Rillo 1.11.1** fixes a problem that could make quick strokes disappear during [tablet writing](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#write-on-a-tablet-preview).

- Quick strokes stay separate, even when you start the next one before the screen refreshes.
- On detailed drawings, the tablet spends less time processing save confirmations while you write.
- On iPad, Rillo handles Apple Pencil taps on the canvas and drawing tools to help prevent missed strokes.

**Already using Rillo?** If the tablet is connected, wait for **Saved to computer** and end the session. Update Rillo on your computer in **Settings → Software Update**, then pair the tablet again on trusted private Wi-Fi.

**Full access starts off for each book.** Enabling it lets Codex run commands, use the network and read, change or delete files. Only use it with material you trust. [How access works](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#what-gets-shared)

**Mac releases require Apple silicon.** For a [local build](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#build-on-your-mac), you need Apple’s Command Line Tools.

**Ask Codex needs [Codex CLI](https://developers.openai.com/codex/cli/).** Install it and run `codex` once to sign in. Books, notes and highlights work without it.

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| Windows | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-Linux-arm64.tar.gz) |

- **Mac** — Open Rillo in Applications. If you use the [Apple silicon DMG](https://github.com/mkuziuk/rillo/releases/latest/download/Folio-macOS-arm64.dmg), macOS may block the unnotarized download.
- **Windows** — Run Setup or follow the [portable ZIP instructions](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#windows).
- **Linux** — Prefer the DEB on Debian and Ubuntu. For other desktops, see [archive installation](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#linux).

Windows builds are unsigned. [Verify your file](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#verify-a-download) before opening it.

[SHA-256 checksums](https://github.com/mkuziuk/rillo/releases/latest/download/SHA256SUMS) · [Reading guide](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md) · [Report a problem](https://github.com/mkuziuk/rillo/issues)
