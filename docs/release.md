**Rillo 1.11.3** adds app-wide scaling, full-window Codex chat and a horizontal lock for zoomed PDFs.

- Adjust **Settings → App scale** from 80% to 150%. Use **Ctrl +**, **Ctrl −** and **Ctrl 0** to enlarge, reduce or reset the interface. On Mac, Command works too.
- Drag the Codex divider all the way left to fill the window. Double-click it to restore the usual width.
- Pan across a zoomed PDF, then swipe again at the edge to turn the page. To keep the same column in view, click the lock beside the zoom controls. Sideways swipes turn pages, and vertical scrolling stays available. Rillo remembers the lock per book.
- Downloads and installed applications use the Rillo name. Linux desktops can match the open window to its launcher icon, and Windows shows the app icon from startup.
- On Linux, choose **Prepare Update** and then **Install and Restart**, just like on Mac. Rillo reopens with your library.

**Full access starts off for each book.** Enabling it lets Codex run commands, use the network and read, change or delete files. Only use it with material you trust. [How access works](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#what-gets-shared)

**Mac releases require Apple silicon.** For a [local build](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#build-on-your-mac), you need Apple’s Command Line Tools.

**Ask Codex needs [Codex CLI](https://developers.openai.com/codex/cli/).** Install it and run `codex` once to sign in. Books, notes and highlights work without it.

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| Windows | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-Linux-arm64.tar.gz) |

- **Mac** — Open Rillo in Applications. If you use the [Apple silicon DMG](https://github.com/mkuziuk/rillo/releases/latest/download/Rillo-macOS-arm64.dmg), macOS may block the unnotarized download.
- **Windows** — Run Setup or follow the [portable ZIP instructions](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#windows).
- **Linux** — Prefer the DEB on Debian and Ubuntu. For other desktops, see [archive installation](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#linux).

Windows builds are unsigned. [Verify your file](https://github.com/mkuziuk/rillo/blob/main/docs/install.md#verify-a-download) before opening it.

[SHA-256 checksums](https://github.com/mkuziuk/rillo/releases/latest/download/SHA256SUMS) · [Reading guide](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md) · [Report a problem](https://github.com/mkuziuk/rillo/issues)
