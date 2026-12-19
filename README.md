# Folio

Read books, PDFs and Markdown offline. Write math notes, sketch diagrams or ask Codex about a page.

**For chat**, install [Codex CLI](https://developers.openai.com/codex/cli/) and run `codex` once to sign in.

## Install

### macOS 13.5+ · Apple silicon

Build locally to avoid the unnotarized DMG. If needed, run `xcode-select --install` first. Then paste both lines into Terminal.

```sh
git clone --depth 1 --branch v1.8.2 https://github.com/mkuziuk/folio.git Folio-1.8.2 &&
./Folio-1.8.2/scripts/install-mac.sh
```

Open **Folio** in Applications. Upgrading from 1.2? Quit Folio and add `--replace` to the second line. [Mac help](docs/install.md#build-on-your-mac)

### Windows

Run **[Setup for Intel or AMD](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe)** or **[Setup for Arm64](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe)**. Open **Folio** from Start. The installers are unsigned. [Windows security warnings](docs/install.md#windows)

### Linux

On **Debian or Ubuntu**, download your DEB and run the matching command in the download folder.

| Download | Install |
| --- | --- |
| [Intel or AMD](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) | `sudo apt install ./Folio-Linux-x64.deb` |
| [Arm64](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) | `sudo apt install ./Folio-Linux-arm64.deb` |

Start **Folio** from the app menu or run `folio-reader`. [Other Linux desktops](docs/install.md#other-linux-desktops)

<details>
<summary>Portable downloads and disk images</summary>

| System | Intel or AMD | Arm64 |
| --- | --- | --- |
| [Linux archive](docs/install.md#other-linux-desktops) | [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |
| [Windows portable](docs/install.md#windows) | [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |

**macOS 13+** · [Apple silicon DMG](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg) ([unnotarized](docs/install.md#using-a-dmg))

[All releases](https://github.com/mkuziuk/folio/releases) · [Verify a download](docs/install.md#verify-a-download) · [SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS)

</details>

## Update Folio

From 1.3 onward, use **Settings → Check for Updates**. Turn on **Check automatically** for a daily check. You decide when to [download and install](docs/install.md#update-folio).

![Folio’s library with ten complete books](docs/library.png)

## Start reading

- Drag files onto the shelf. Rearrange covers or drop them into folders.
- Click a cover to read. Turn pages with ← and →.
- Double-click an illustration or click once and choose **Zoom**. Scroll to zoom, drag to move around and press **Esc** to return.
- Open [**Aa**](docs/settings.png) for fonts, colors, margins and page layouts.
- The gear beside **Aa** opens **Settings**. Change **Chat font size** there for every book.
- Folio remembers which books you left with **Contents**, **Bookmarks** or **Notes** open.

## Highlights, notes and math

- Select text to highlight it, add a note or **Ask Codex**.
- To put a page note on a different page, change the page number above the note before saving.
- Use **Select area** for diagrams and **Recognize text** for scans.
- [Sketch a canvas note](#sketch-a-canvas-note) to draw on a clipping or plot a function.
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
- Attach pages, images or notes with **+**. Use **Search book** to attach a passage. Paste a screenshot, drop a document into the chat or use **+ → Attach files…**. You can compare a PDF or Word document without importing it into the library.
- Folio remembers the last shelf and scroll position. Each book restores its open or closed chat panel and the conversation you selected. Each conversation keeps its draft, model, reasoning level, speed and current-page choice.
- Replies appear in blocks as Codex writes. Click a citation to check the source or save a reply as a note.
- Select words in a reply and choose **Quote in chat**. Click the quote and choose **Show reply** to find those words again.

**[What gets shared?](docs/guide.md#what-gets-shared)** Codex receives your question, book title, author, reading position, recent chat and attachments.

**Book access** controls page lookups. **Avoid spoilers** limits them to pages you’ve reached. You can still ask about the exact text you select, even if it wraps onto another page.

- **+ → Connect folder…** gives this chat read-only access to PDF, text and Markdown references. Replies list the files and pages used.
- Click **Full access** beside **+** to turn it on or off immediately. It starts off in each book. New chats inherit the current chat’s setting in that book. Existing conversations keep their own choice after a restart. Codex can run commands, use the network, and read, change or delete files. Only enable it for material you trust.
- Select a heading, choose **Ask Codex**, then ask “Move the note you just saved to this heading.” Codex can also add notes to selected text, images and areas. Open **Note saved** to read or edit the result.
- With **Full access** on, try “Make a canvas note with a plot of sin(x) and label the first peak.” You can edit the drawing yourself or ask Codex to change it.

Ask “Update this document in place” to keep the same shelf entry and chat. **Undo edit** restores the previous version. To keep both editions, ask for a separate copy. [How editing works](docs/guide.md#what-gets-shared)

### Capture an area

On page 3 of the [Harbor Almanac](output/pdf/Harbor-Almanac.pdf), click **Select area**, drag around the markers and choose **Ask Codex**.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/select-area.png">
  <img src="docs/select-area.gif" width="900" alt="Folio captures three tide markers on a scanned page and previews the cropped diagram in the Codex panel.">
</picture>

Check the crop, then ask [“Which marker is tallest?”](docs/example.png)

### Sketch a canvas note

On the [Harbor Almanac cover](output/pdf/Harbor-Almanac.pdf), use **Select area → Add note → Canvas → Draw on clipping**. Sketch a sailboat, plot `sin(πx/6)` and mark high tide. The original page stays intact.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/canvas-notes.png">
  <img src="docs/canvas-notes.gif" width="900" alt="A reader draws a straight mast and freehand sails on a harbor clipping, then points an arrow from the highlighted High tide label to the peak of a sine wave.">
</picture>

Choose **Line** (L) or **Arrow** (A) and drag. Hold **Shift** to snap to 45° steps. Press **V**, select the line or arrow, then drag either end to adjust it.

For a blank canvas, open **Notes → Add canvas note**. [Canvas shortcuts and Codex examples](docs/guide.md#canvas-notes)

## Supported files

[Supported formats](docs/guide.md#books-documents-and-scans) include EPUB, PDF, Markdown, MOBI, AZW3, DjVu, DOCX and comics. Use DRM-free files.

- For Markdown with local images, import the parent folder.
- Some older formats need [calibre](https://calibre-ebook.com/).

## Shortcuts and backup

Press **⌘/** on Mac or **Ctrl+/** on Windows and Linux for [keyboard shortcuts](docs/guide.md#keyboard-shortcuts).

To back up your books and notes, quit Folio and copy the entire [library folder](docs/guide.md#keep-your-library).

**Removing a book also deletes its notes and chats.**

## Development

Build on the target OS and CPU with Node.js 26 and npm. If you use nvm, run `nvm install` in the project directory to select the pinned version. Packages go to `release/files`.

```sh
npm ci
npm test
npm run dist
npm run test:package
```

<details>
<summary>Build requirements, testing and releases</summary>

- **macOS** — Apple silicon, Arm64 Node.js and Xcode Command Line Tools
- **Windows** — Inno Setup 6 for the installer
- **Linux** — `dpkg-deb` and GNU tar

Package tests run offscreen with a temporary library and a simulated Codex CLI. To check permissions with the installed Codex CLI, run `node tests/fixtures/cli-access.mjs "$(command -v codex)"` on macOS or Linux. This uses a temporary CLI home and a local test endpoint. It checks writes before, during and after a grant, including revocation while a command is running.

- On headless Linux, run `xvfb-run -a npm run test:package`.
- `npm run test:e2e` requires macOS tools.
- `npm run dev` opens a visible window.
- `FOLIO_USER_DATA` sets the library folder. `FOLIO_CODEX` sets the absolute CLI path.

Run the [Release workflow](https://github.com/mkuziuk/folio/actions/workflows/release.yml) manually to test all five targets without publishing.

For a Microsoft Store submission, see [Windows packaging](docs/distribution.md#windows).

To publish, update the npm version, the install command above, the [Mac guide](docs/install.md#build-on-your-mac) and [release notes](docs/release.md), then push the matching `vX.Y.Z` tag.

</details>

[Reading guide](docs/guide.md) · [Credits and sources](docs/credits.md) · [Shelf artwork](docs/cover-art.md)
