# Folio

Read books, PDFs and Markdown offline. Take math notes or ask Codex about text and diagrams.

**For chat**, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

## Download

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| macOS 13 or later | [Intel Mac](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-x64.dmg) | [Apple silicon](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg) |
| Windows | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |

[All releases](https://github.com/mkuziuk/folio/releases) · [SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS)

<details>
<summary>Installation and security warnings</summary>

- **Mac** — Open the DMG and drag Folio into Applications.
- **Windows** — Run Setup or extract the ZIP and open `Folio.exe`.
- **Linux** — Install the DEB or extract the archive and run `./Folio/Folio`.

The Linux archive requires Chromium’s user namespace sandbox.

The Mac app is ad hoc signed and unnotarized. Windows builds are unsigned. Both systems may show warnings.

</details>

![Folio’s library with ten complete books](docs/library.png)

## Start reading

- Drag files onto the shelf. Rearrange covers or drop them into folders.
- Click a cover to read. Turn pages with ← and →.
- Open [**Aa**](docs/settings.png) for fonts, colors, margins and page layouts.

## Highlights, notes and math

- Select text to highlight it, add a note or **Ask Codex**.
- Use **Select area** for diagrams and **Recognize text** for scans.
- Export notes and chats as Markdown, including pictures.

### Try a math note

On the [sample calculus page](output/pdf/Area-between-curves.pdf), right-click the question in **Exercise 5.3** and choose **Add note**.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/math-notes.png">
  <img src="docs/math-notes.gif" width="900" alt="Folio previews the integral as you type. The saved solution shows an area of one sixth beside the graph.">
</picture>

```markdown
Each vertical strip has height $x-x^2$.

$$A = \int_0^1 (x-x^2)\,dx = \frac{1}{6}$$
```

Folio previews inline math (`$…$`) and display math (`$$…$$`) as you type.

Click a formula to edit it. Save the note, then click the highlight to reopen it.

## Ask about a book

- In [**Ask Codex**](docs/reading.png), choose a model, reasoning effort and speed.
- Attach pages, passages, images or notes with **+**.
- Click a citation to check the source. Save a reply as an editable note.

**[What gets shared?](docs/guide.md#what-gets-shared)** Codex receives your question, book title, author, reading position, recent chat and attachments.

**Book access** controls page lookups. **Avoid spoilers** limits them to pages you’ve reached.

### Capture an area

On page 3 of the [Harbor Almanac](output/pdf/Harbor-Almanac.pdf), click **Select area**, drag around the markers and choose **Ask Codex**.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/select-area.png">
  <img src="docs/select-area.gif" width="900" alt="Folio captures three tide markers on a scanned page and previews the cropped diagram in the Codex panel.">
</picture>

Check the crop, then ask [“Which marker is tallest?”](docs/example.png)

## Supported files

[Supported formats](docs/guide.md#books-documents-and-scans) include EPUB, PDF, Markdown, MOBI, AZW3, DjVu, DOCX and comics. Use DRM-free files.

- For Markdown with local images, import the parent folder.
- Some older formats need [calibre](https://calibre-ebook.com/).

## Shortcuts and backup

Press **⌘/** on Mac or **Ctrl+/** on Windows and Linux for [keyboard shortcuts](docs/guide.md#keyboard-shortcuts).

To back up your books and notes, quit Folio and copy the entire [library folder](docs/guide.md#keep-your-library).

**Removing a book also deletes its notes and chats.**

## Development

Build on the target OS and CPU with Node.js 26 and npm. Packages go to `release/files`.

```sh
npm ci
npm test
npm run dist
npm run test:package
```

<details>
<summary>Build requirements, testing and releases</summary>

- **macOS** — Xcode Command Line Tools
- **Windows** — Inno Setup 6 for the installer
- **Linux** — `dpkg-deb` and GNU tar

Package tests run offscreen with a temporary library and a simulated Codex CLI.

- On headless Linux, run `xvfb-run -a npm run test:package`.
- `npm run test:e2e` requires macOS tools.
- `npm run dev` opens a visible window.
- `FOLIO_USER_DATA` sets the library folder. `FOLIO_CODEX` sets the absolute CLI path.

Run the [Release workflow](https://github.com/mkuziuk/folio/actions/workflows/release.yml) manually to test all six targets without publishing.

To publish, update the npm version and [release notes](docs/release.md), then push the matching `vX.Y.Z` tag.

</details>

[Reading guide](docs/guide.md) · [Credits and sources](docs/credits.md) · [Shelf artwork](docs/cover-art.md)
