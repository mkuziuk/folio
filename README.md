# Folio

A desktop reader for books, PDFs and Markdown. Organize a shelf, annotate pages and ask questions about passages or diagrams alongside the book.

**Ask Codex requires [Codex CLI](https://developers.openai.com/codex/cli/).** Install it on the same computer, then run `codex` once to sign in. Books, highlights and notes work offline without Codex.

## Download

| System | Intel or AMD (x64) | Arm64 |
| --- | --- | --- |
| macOS 13 or later | [Intel Mac](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-x64.dmg) | [Apple silicon](https://github.com/mkuziuk/folio/releases/latest/download/Folio-macOS-arm64.dmg) |
| Windows | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-x64.zip) | [Setup](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64-Setup.exe) · [ZIP](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Windows-arm64.zip) |
| Linux | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-x64.tar.gz) | [DEB](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.deb) · [tar.gz](https://github.com/mkuziuk/folio/releases/latest/download/Folio-Linux-arm64.tar.gz) |

- **Mac** — Open the disk image and drag Folio into Applications.
- **Windows** — Run Setup or extract the entire ZIP and open `Folio.exe`.
- **Linux** — Install the DEB on Debian or Ubuntu. On other distributions, extract the archive and run `./Folio/Folio`. The archive needs a system that allows Chromium’s user namespace sandbox.

The Mac build has an ad hoc signature and is unnotarized. Windows builds are unsigned. Your system may show a security warning. [All releases](https://github.com/mkuziuk/folio/releases) include [SHA-256 checksums](https://github.com/mkuziuk/folio/releases/latest/download/SHA256SUMS).

![Folio’s library with ten complete books](docs/library.png)

## Start reading

Click **Add books** or drag files or a folder onto the shelf. Folio keeps a local copy, so moving the original won’t affect your place. Drag covers to reorder them or drop them into folders. Drop a cover on **All books** to move it out of a folder. Right-click to change its details or artwork.

Click a cover to open the book. Use the arrows to turn pages and click the page number to jump. In [**Aa**](docs/settings.png), choose a single page, two pages or continuous scrolling. Adjust the paper, type, margins and spacing for one book or your entire library.

The ten starter books are complete editions. You can remove or restore them in Settings.

## Highlights, notes and math

Select text or right-click a paragraph to highlight it, add a note or ask a question. For a diagram, click the image or use **Select area** to draw a box. **Recognize text** makes scanned pages searchable offline with Apple Vision on macOS and English and Russian Tesseract models on Windows and Linux.

Notes, chat and Markdown books render equations. Export notes or chats as Markdown, including pictures.

### Try a math note

Open the [sample calculus page](output/pdf/Area-between-curves.pdf) in Folio. Right-click the question in **Exercise 5.3**, choose **Add note** and try this solution.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/math-notes.png">
  <img src="docs/math-notes.gif" width="900" alt="Folio previews the integral as you type. The saved solution shows an area of one sixth beside the graph.">
</picture>

```markdown
Each vertical strip has height $x-x^2$.

$$A = \int_0^1 (x-x^2)\,dx = \frac{1}{6}$$
```

Folio previews inline math (`$…$`) and display math (`$$…$$`) just below what you type. Click a formula to edit it. Choose **Read** to check the whole note, then **Save**. Click the highlight to reopen your solution beside the graph.

## Ask about a book

![A page of Moby Dick with the Codex panel open](docs/reading.png)

Open **Ask Codex** and choose a model, reasoning effort and speed. Attach passages, pages, images or notes with **+**. Pin a reference to keep it while turning pages. Click a citation to check the source or save a reply as an editable note.

Try the [Harbor Almanac](output/pdf/Harbor-Almanac.pdf). On page 3, select the three markers and ask which is tallest. Then ask when the keeper lit the lamp on page 4. [See the example](docs/example.png).

**What gets shared?** Sending a question uses your signed-in Codex account. It includes the book title, author, current location, recent conversation and attached material. **Book access** controls whether Codex can look up more pages. **Avoid spoilers** limits lookups to pages you’ve reached. If chat cannot connect, run `codex login status` in a terminal and choose **Reconnect**.

## Supported files

Folio opens DRM-free EPUB, PDF, Markdown, MOBI, AZW3, FB2, FB3, DjVu, comic archives, DOCX, HTML, text, multi-page TIFF and other formats. Markdown headings become chapters. Include the parent folder to import linked local images.

Some legacy formats require [calibre](https://calibre-ebook.com/), including RTF and ODT on Windows and Linux. macOS can also convert DOC, WordML, WebArchive, HEIC and HEIF. See the [full format list and reading guide](docs/guide.md#books-documents-and-scans).

## Shortcuts and backup

| Action | Mac | Windows / Linux |
| --- | --- | --- |
| Add books | ⌘O | Ctrl+O |
| Find in book | ⌘F | Ctrl+F |
| Add a note | ⌘N | Ctrl+N |
| Ask Codex | ⌘J | Ctrl+J |
| Select an area | ⇧⌘X | Ctrl+Shift+X |
| Back to library | ⌘L | Ctrl+L |
| All shortcuts | ⌘/ | Ctrl+/ |

To back up your books, progress, notes and chats, quit Folio and copy the entire [library folder](docs/guide.md#keep-your-library). Keep the backup private. Removing a book also deletes its local annotations and conversations.

## Development

Use Node.js 26 and npm. Build on the target OS and CPU. macOS needs Xcode Command Line Tools, Windows needs Inno Setup 6 for the installer, and Linux needs `dpkg-deb` and GNU tar.

```sh
npm ci
npm test
npm run dist
npm run test:package
```

Downloads are written to `release/files`. Package tests use an offscreen window, a temporary library and a Codex fixture. On Linux, run them with a display or `xvfb-run -a`. The full `npm run test:e2e` suite uses Mac tools. `npm run dev` opens a visible window. Use `FOLIO_USER_DATA` to isolate a development library and `FOLIO_CODEX` for an absolute CLI path.

A manual [Release workflow](https://github.com/mkuziuk/folio/actions/workflows/release.yml) run tests all six targets without publishing. For a release, update the npm version and [release notes](docs/release.md), then push the matching `vX.Y.Z` tag.

[Reading guide](docs/guide.md) · [Credits and sources](docs/credits.md) · [Shelf artwork](docs/cover-art.md)
