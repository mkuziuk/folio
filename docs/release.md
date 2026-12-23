**Rillo 1.12.0** lets you [switch notes from either screen](https://github.com/mkuziuk/rillo/blob/main/docs/guide.md#write-on-a-tablet-preview) without scanning another code. Select text or an image and tap the tablet icon beside **Add note**, or open **Write on tablet** in an existing note.

**Before updating a Mac that uses Library Sync**, save your recovery key from **Settings → Manage Sync → Show Recovery Key**. After updating, reconnect to the same folder or account with that key or approval from a trusted computer. Choose your preferred schedule again. Rillo keeps your local library and no longer asks for Keychain access.

- **Tablet writing** starts with horizontal scrolling and zoom locked. Scroll down as you write, or tap the lock beside the zoom percentage to pan and pinch.
- **Canvas images** have edge handles. Drag inward to trim a diagram or outward to restore the original. The full image stays in the editable note.
- Retracing a **highlight** in the same color keeps the shading even. You can still edit and undo each stroke.
- **Adaptive sync** checks every five minutes and can sync sooner after edits. Choose **Every 5 minutes** for a fixed schedule.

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
