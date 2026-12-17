# Folio

A personal Mac reader with a single-window library, adjustable pages and a Codex conversation alongside the book.

Open **Folio** from your personal Applications folder (`~/Applications/Folio.app`). The packaged copy is also in [release/Folio.app](release/Folio.app). You can read offline without opening Terminal. Press **⌘/** at any time for the in-app guide.

![Folio’s library with ten complete books](docs/library.png)

## Start reading

1. **Add a book.** Click **Add books** or drag files or a folder from Finder. For a single document, Finder’s **Open With → Folio** imports it and opens the reader. Folio works with a local copy. Moving the original later will not affect your place. During a folder import, **Stop** keeps books already added and discards unfinished copies.
2. **Arrange your shelf.** Drag a cover between books to reorder it. Drop it on a folder, the new-folder icon, or **Favorites**. Drop on **All books** to move it out of its folder. Hold **⌘** or **Shift** to select several. Right-click a cover to change the title, author or artwork, save a copy, mark it finished or remove it.
3. **Click a cover.** Use the arrow keys, the outer margins or the controls at the bottom. Click the page number to jump. Open the contents panel for chapters, bookmarks, notes or document thumbnails.
4. **Make the page yours.** In [**Aa**](docs/settings.png), try Single page, Two pages or Scroll. Choose a paper color, brightness, typeface, spacing or width. Turn on **Customize for this book** first to keep its settings separate. A narrow window automatically fits one page.
5. **Come back to a passage.** Select words or right-click a paragraph. Choose a highlight color, add a note or ask Codex. Click a highlight to edit it. A footnote opens in place. Following a link, search result or citation gives you a way back.

The ten starter books are complete editions. You can remove or restore them from **Settings**. Removing a book also deletes its local progress, notes and conversations. Your original files stay in place.

## Markdown notes and formulas

Press **⌘N** to write a page note, or select a passage and choose **Add note**. Use the toolbar to format a selection. The **Σ** button wraps an expression in dollar signs.

- Type `$x^2$` for inline math or `$$x^2$$` for a display equation. You can also put the two `$$` fences on separate lines. The result appears under the expression as you edit it. Move away to see the typeset formula in the text, then click it to edit again.
- **Read** shows the full note with tables, lists, links, code blocks and equations. **⌘E** switches between Read and Edit. Save from either view with **⌘Return**. Notes and exports keep the Markdown source.
- In **Notes**, click the note text to read it. Click its page or excerpt to return to the book. A saved Codex answer is an editable copy independent of the conversation.
- Chat, notes and Markdown books also accept `\(…\)` and `\[…\]`. In chat or Read, click a display equation to enlarge it or copy its LaTeX. Long formulas scroll horizontally.

## Ask about the book

![A page of Moby Dick with the Codex panel open](docs/reading.png)

Press **⌘J**. The three menus below the question box select the **model**, **reasoning effort** and **speed** available from your Codex CLI. Switching models returns speed to Standard. Faster tiers can use more of your allowance.

- **Ask about the page.** Click its chip to preview the context. Pin it to refer back while turning pages. The **×** removes a reference.
- **Ask about a passage.** Select it and choose **Ask Codex**. Explicit references replace automatic current-page context. Use **+** to add the current page alongside them.
- **Compare passages without losing your place.** Choose **+ → Find a passage…** or press **⌘F**. Use **Ask Codex** beside a match to attach its surrounding text. Click the reference to [preview the match](docs/passage.png) before sending.
- **Compare pages.** Choose **+ → Add pages…** and enter a number or range such as `12–14`. You can attach up to eight references, including saved notes and bookmarks.
- **Inspect a figure.** Click an illustration or use **⇧⌘X** to draw a box over a diagram or scan. Enlarge it and move around to ask about a detail. Use **Include page image** for the whole page. Choose a model with image support.
- **Check the answer.** Click a page reference to return to the supporting passage. The book lookup menu under an answer shows which searches or pages were used. The bookmark button saves the answer as an editable note.
- **Follow up.** Pin references to keep them in view, or open a past reference and choose **Use in next question**. Conversations are grouped by book. Use the history button to switch, rename, export or delete them.

Close the panel to keep reading while Codex works. Leaving the book stops the question. You can return to the conversation and retry an interrupted reply. A reply can be wrong, so check the cited text.

### Try a diagram and a page lookup

Drag the five-page [Harbor Almanac](output/pdf/Harbor-Almanac.pdf) onto the shelf. It’s a fictional field journal made for trying Folio. On page 3, press **⇧⌘X**, draw a box around the three markers and their labels, and select **Ask Codex**. With book search enabled and spoilers allowed, try this question.

> Which of these markers is tallest? When did the keeper light the lamp on page 4? Check the book and cite both pages.

The eastern marker is tallest. Click **p. 4** in the answer to [check the time in the journal](docs/citation.png). Page 3 is an image. Use **Recognize text** to highlight the field note below the diagram. On page 5, each log entry is a link back to its page.

![A live Codex reply using a selected diagram and a page lookup](docs/example.png)

### What gets shared

Reading, search, highlights and scan recognition work locally. Opening the chat checks the CLI connection and reads the available models. Sending a question uses your signed-in Codex account. Folio supplies the question, book title and author, current location, recent conversation text and attached passages or images. Page text is limited to 16,000 characters per reference.

Under **Book access**, **Search the open book** lets Codex see chapter information and request relevant pages, searches and page images. Turn it off to disable those lookups. **Avoid spoilers** limits lookups to the visible and earlier pages. It also asks the model to avoid later events, although the model may already know the book. These settings apply to the next question. Start a new chat for a fresh conversation.

Folio starts the CLI through its local app server with an ephemeral, read-only session, no working environment and a small set of book tools. Folio stores its own chat history locally. If the CLI is unavailable, you can still read. Check `codex login status` in Terminal and use `codex login` if needed, then select **Reconnect**. See the [Codex CLI guide](https://developers.openai.com/codex/cli/) for installation.

## Books, documents and scans

| Kind              | Supported inputs                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| E-books           | EPUB, Kobo EPUB, unpacked EPUB packages, compatible iBooks files, MOBI, AZW, AZW3, KF8, PRC, FB2, FB2.ZIP, FBZ and FB3 |
| Fixed pages       | PDF, compatible AZW4 Print Replica, DjVu, image-based fixed-layout EPUB and multi-page TIFF                            |
| Comics            | CBZ, CBR, CBT, CB7 and supported image archives in ZIP, RAR or 7z                                                      |
| Writing and notes | Markdown, TXT, HTML, XHTML, DOCX, DOC, RTF, ODT, WordML and WebArchive                                                 |
| Other books       | PalmDOC PDB, TCR, HTMLZ, TXTZ, ZHTML and ZIP collections                                                               |
| Pictures          | JPEG, PNG, GIF, WebP, BMP, AVIF, HEIC, HEIF and TIFF                                                                   |

**PDFs and scans.** Open a password-protected PDF with its password. Folio does not save that password. Use the lower-right controls for zoom, fit and page rotation. When a PDF includes page labels, the footer shows both numbers. Choose **Page labels** in the page jump or **Add pages** to enter a label like `iv` or a range like `12–14`. Codex citations use the page positions in the file. To select words on a scan, choose **Recognize text**. For a whole document, open search and select **Recognize scanned pages**. Apple Vision runs on this Mac and results are cached with the book. Check recognition against the page before relying on it.

**Markdown.** Open a `.md` file like any other book. Headings become chapters. Tables, fenced code, math, footnotes, checklists, front matter and local illustrations are supported. Include the parent folder when a note refers to pictures in a sibling folder. Folio copies referenced local images within the selected folder and skips remote images, absolute paths and symlinks. You can also open a ZIP containing a Markdown manuscript and its illustrations. Files are read as snapshots. Reimport an edited document to keep a separate version.

**Compatibility.** Use DRM-free editions. Reflowable books adopt Folio’s typography and page numbers can change with the layout. Interactive content, publisher scripts and some complex fixed layouts are unsupported. Word and other rich documents are converted for reading. Some legacy formats such as LIT, LRF, PML, RB, SNB, CHM, CBC or KFX require an optional local [calibre](https://calibre-ebook.com/) installation and a compatible converter. No converter can guarantee every edition.

## Keyboard shortcuts

| Action                                 | Shortcut              |
| -------------------------------------- | --------------------- |
| Add books or a folder                  | ⌘O                    |
| Create a folder                        | ⇧⌘N                   |
| Search the library or book             | ⌘F                    |
| Turn pages                             | ← / →                 |
| Jump to a page                         | ⌘G                    |
| Contents                               | ⇧⌘T                   |
| Reading settings                       | ⇧⌘A                   |
| Enlarge or reduce                      | ⌘+ / ⌘−               |
| Show or hide reader controls           | F                     |
| Bookmark this page                     | ⌘D                    |
| Add a note                             | ⌘N                    |
| Switch note view                       | ⌘E                    |
| Save a note                            | ⌘Return               |
| Notes and highlights                   | ⇧⌘H                   |
| Select an area                         | ⇧⌘X                   |
| Ask Codex                              | ⌘J                    |
| Send a question or insert a line break | Return / Shift Return |
| Back to library                        | ⌘L                    |
| Close a panel or selection             | Esc                   |
| App settings                           | ⌘,                    |

## Keep your library

Folio stores the catalog, settings, progress, notes, recognized text and chats in `~/Library/Application Support/Folio Reader/Folio.sqlite3`. The `Books` folder next to it holds imported files and reading copies. To back up the library, quit Folio and copy the entire **Folio Reader** folder. It can contain private text and images. It is local and is not separately encrypted by Folio.

For a portable copy of annotations, open **Notes** and choose **Export**. Filters apply to the export. For a conversation, use **Chat history → Export current chat…**. Both produce Markdown, including saved pictures.

## Development

The Mac build uses Electron, TypeScript, React, Vite, SQLite and two small Swift helpers. Build on a Mac with a recent Node.js release, npm and Apple Command Line Tools. The current build was tested on Apple silicon with Node.js 26.

```sh
npm ci
npm run typecheck
npm test
npm run test:e2e
npm run package
```

The last command rebuilds and verifies [release/Folio.app](release/Folio.app). It uses a local ad hoc signature and is intended for this Mac. It does not publish the app or replace an installed copy.

The end-to-end suite creates a separate, invisible macOS agent, temporary libraries and an isolated CLI protocol fixture. It checks that test windows stay offscreen and cannot take focus. Use `swift tests/fixtures/focus.swift npm run test:e2e` to also count macOS Space changes and fail if the test agent activates. It does not send questions to a live model. To exercise a packaged build, use `FOLIO_TEST_APP="$PWD/release/Folio.app" npx playwright test`. The manual launch commands `npm start` and `npm run dev` open a normal visible window. Use `FOLIO_USER_DATA` for a separate development library and `FOLIO_CODEX` for an absolute CLI executable path.

The main process owns storage, import, native helpers and Codex. The context-isolated preload exposes a typed interface to the renderer. The reader shares one location and annotation model across reflowable books and fixed documents. See [credits and sources](docs/credits.md) and [shelf artwork](docs/cover-art.md).
