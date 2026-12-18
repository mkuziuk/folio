# Folio reading guide

Press **⌘/** on macOS or **Ctrl+/** on Windows and Linux for the in-app guide. Throughout this guide, use **Ctrl** for **⌘**, **Shift** for **⇧** and **Enter** for **Return** on Windows and Linux.

1. **Add a book.** Click **Add books** or drag files or a folder onto the shelf. On Windows and Linux, **Ctrl+Shift+O** opens the folder picker. **Open With → Folio** imports a document and opens it in the reader. Folio works with a local copy. Moving the original later will not affect your place. During a folder import, **Stop** keeps books already added and discards unfinished copies.
2. **Arrange your shelf.** Drag a cover between books to reorder it. Drop it on a folder, the new-folder icon, or **Favorites**. Drop on **All books** to move it out of its folder. Hold **⌘** or **Shift** to select several. Right-click a cover to change the title, author or artwork, save a copy, mark it finished or remove it.
3. **Click a cover.** Use the arrow keys, the outer margins or the controls at the bottom. Click the page number to jump. Open the contents panel for chapters, bookmarks, notes or document thumbnails.
4. **Make the page yours.** In [**Aa**](settings.png), try Single page, Two pages or Scroll. Choose a paper color, brightness, typeface, spacing or width. Turn on **Customize for this book** first to keep its settings separate. A narrow window automatically fits one page.
5. **Come back to a passage.** Select words or right-click a paragraph. Choose a highlight color, add a note or ask Codex. Click a highlight to edit it. A footnote opens in place. Following a link, search result or citation gives you a way back.

The ten starter books are complete editions. You can remove or restore them from **Settings**. Removing a book also deletes its local progress, notes and conversations. Your original files stay in place.

## Markdown notes and formulas

Press **⌘N** to write a page note, or select a passage and choose **Add note**. Use the toolbar to format a selection. The **Σ** button wraps an expression in dollar signs.

- Type `$x^2$` for inline math or `$$x^2$$` for a display equation. You can also put the two `$$` fences on separate lines. The result appears under the expression as you edit it. Move away to see the typeset formula in the text, then click it to edit again.
- **Read** shows the full note with tables, lists, links, code blocks and equations. **⌘E** switches between Read and Edit. Save from either view with **⌘Return**. Notes and exports keep the Markdown source.
- In **Notes**, click the note text to read it. Click its page or excerpt to return to the book. A saved Codex answer is an editable copy independent of the conversation.
- Chat, notes and Markdown books also accept `\(…\)` and `\[…\]`. In chat or Read, click a display equation to enlarge it or copy its LaTeX. Long formulas scroll horizontally.

## Ask about the book

![A page of Moby Dick with the Codex panel open](reading.png)

Press **⌘J**. The three menus below the question box select the **model**, **reasoning effort** and **speed** available from your Codex CLI. Switching models returns speed to Standard. Faster tiers can use more of your allowance. Replies appear a block at a time, keeping equations, lists and code readable as they arrive.

- **Ask about the page.** Click its chip to preview the context. Pin it to refer back while turning pages. The **×** removes a reference.
- **Ask about a passage.** Select it and choose **Ask Codex**. With **Avoid spoilers** on, the exact selection still works across a page break or after the chat resizes the book. Later page lookups remain blocked. Explicit references replace automatic current-page context. Use **+** to add the current page alongside them.
- **Compare passages without losing your place.** Choose **+ → Find a passage…** or press **⌘F**. Use **Ask Codex** beside a match to attach its surrounding text. Click the reference to [preview the match](passage.png) before sending.
- **Write notes and edit a book.** Choose **+ → Enable full access…** and review the prompt. Ask “Save the missing conditions as a note on this page” or “Correct this chapter in place.” Click **Note saved** to review the note. An in-place change refreshes the open book. **Undo edit** in the reply restores the previous version, even after restarting.
- **Keep both editions.** Ask for a separate copy, then choose **Open revision**. If an earlier chat reply already saved a revision, reopen the original book and that chat, enable Full access and ask “Apply your last saved revision to this book in place.” The earlier copy stays on the shelf.
- **Compare a book with course notes.** Choose **+ → Connect folder… → Choose folder…** and select a course folder. Try “Compare the definition on this page with the lecture on Brownian motion in CU.” Below the reply, Folio lists the files and PDF pages or text sections that Codex consulted. Click **×** beside the folder to disconnect.
- **Compare pages.** Choose **+ → Add pages…** and enter a number or range such as `12–14`. You can attach up to eight references, including saved notes and bookmarks.
- **Inspect a figure.** Click an illustration or use **⇧⌘X** to draw a box over a diagram or scan. Enlarge it and move around to ask about a detail. Use **Include page image** for the whole page. Choose a model with image support.
- **Check the answer.** Click a page reference to return to the supporting passage. The book lookup menu under an answer shows which searches or pages were used. The bookmark button saves the answer as an editable note.
- **Follow up.** Pin references to keep them in view, or open a past reference and choose **Use in next question**. Conversations are grouped by book. Use the history button to switch, rename, export or delete them.

Close the panel to keep reading while Codex works. Leaving the book stops the question. You can return to the conversation and retry an interrupted reply. A reply can be wrong, so check the cited text.

### Try a diagram and a page lookup

Drag the five-page [Harbor Almanac](../output/pdf/Harbor-Almanac.pdf) onto the shelf. It’s a fictional field journal made for trying Folio. On page 3, press **⇧⌘X**, draw a box around the three markers and their labels, and select **Ask Codex**. With book search enabled and spoilers allowed, try this question.

> Which of these markers is tallest? When did the keeper light the lamp on page 4? Check the book and cite both pages.

The eastern marker is tallest. Click **p. 4** in the answer to [check the time in the journal](citation.png). Page 3 is an image. Use **Recognize text** to highlight the field note below the diagram. On page 5, each log entry is a link back to its page.

![A live Codex reply using a selected diagram and a page lookup](example.png)

### What gets shared

Reading, search, highlights and scan recognition work locally. Opening the chat checks the CLI connection and reads the available models. Sending a question uses your signed-in Codex account. Folio supplies the question, book title and author, current location, recent conversation text and attached passages or images. Page text is limited to 16,000 characters per reference.

Under **Book access**, **Search the open book** lets Codex see chapter information and request relevant pages, searches and page images. Turn it off to disable those lookups. **Avoid spoilers** limits lookups to the visible and earlier pages. It also asks the model to avoid later events, although the model may already know the book. These settings apply to the next question. Start a new chat for a fresh conversation.

A connected folder is read-only for this chat. Codex can request matching filenames and subfolder names, excerpts and individual PDF page images. Book spoiler limits apply only to the open book. Choose a folder whose contents you are comfortable sharing. Disconnecting, switching chats or leaving the book ends access. Earlier replies and source labels stay in chat history.

Folio looks for PDFs up to 32 MiB and UTF-8 text or Markdown files up to 2 MiB. It skips dotfiles and links. If a folder is large, choose a smaller subfolder. Reconnect to refresh the file list after adding or editing files.

**Full access** is off by default and replaces any connected folder. It lets Codex run commands, use the network, and read, change or delete files accessible to your account without further confirmation. Files and command output may be sent to Codex. Page limits and the book search switch only govern Folio’s own lookups. They cannot constrain shell commands. Use this mode only for work and documents you trust.

Folio imports its own copy of a book. When you ask Codex to update the open document, Folio checks that the edited file opens and applies the change to that library entry. The title, chat, notes, reading position and shelf location stay with it. Page numbers and highlight positions can shift if the layout or text changes. Folio retains the initial import and one undo step. For a direct edit to a file outside Folio, specify its path. Back up important files first. A revised Markdown book keeps its imported illustrations. To replace the image files themselves, specify the original source folder. The ability to edit particular formats, including PDFs, depends on the tools available on your computer.

Choose **Full access → Turn off full access**, switch chats or leave the book to end access. Hiding the chat panel keeps the session open. Revoking access stops the active reply and discards the working copy. It cannot undo completed writes to external files.

Without Full access, Folio starts the CLI with an ephemeral, read-only session, no command environment and the enabled reader tools. Folio stores its own chat history locally. If the CLI is unavailable, you can still read. Check `codex login status` in a terminal and use `codex login` if needed, then select **Reconnect**. See the [Codex CLI guide](https://developers.openai.com/codex/cli/) for installation.

## Books, documents and scans

| Kind              | Supported inputs                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| E-books           | EPUB, Kobo EPUB, unpacked EPUB packages, compatible iBooks files, MOBI, AZW, AZW3, KF8, PRC, FB2, FB2.ZIP, FBZ and FB3 |
| Fixed pages       | PDF, compatible AZW4 Print Replica, DjVu, image-based fixed-layout EPUB and multi-page TIFF                            |
| Comics            | CBZ, CBR, CBT, CB7 and supported image archives in ZIP, RAR or 7z                                                      |
| Writing and notes | Markdown, TXT, HTML, XHTML, DOCX, DOC, RTF, ODT, WordML and WebArchive                                                 |
| Other books       | PalmDOC PDB, TCR, HTMLZ, TXTZ, ZHTML and ZIP collections                                                               |
| Pictures          | JPEG, PNG, GIF, WebP, BMP, AVIF, HEIC, HEIF and TIFF                                                                   |

**PDFs and scans.** Open a password-protected PDF with its password. Folio does not save that password. Use the lower-right controls for zoom, fit and page rotation. When a PDF includes page labels, the footer shows both numbers. Choose **Page labels** in the page jump or **Add pages** to enter a label like `iv` or a range like `12–14`. Codex citations use the page positions in the file. To select words on a scan, choose **Recognize text**. For a whole document, open search and select **Recognize scanned pages**. Recognition runs locally with Apple Vision on macOS and bundled English and Russian Tesseract models on Windows and Linux. Folio caches the results with the book. Check recognition against the page before relying on it.

**Markdown.** Open a `.md` file like any other book. Headings become chapters. Tables, fenced code, math, footnotes, checklists, front matter and local illustrations are supported. Include the parent folder when a note refers to pictures in a sibling folder. Folio copies referenced local images within the selected folder and skips remote images, absolute paths and symlinks. You can also open a ZIP containing a Markdown manuscript and its illustrations. Files are read as snapshots. Reimport an edited document to keep a separate version.

**Compatibility.** Use DRM-free editions. Reflowable books adopt Folio’s typography and page numbers can change with the layout. Interactive content, publisher scripts and some complex fixed layouts are unsupported. DOCX opens on all platforms. macOS also converts DOC, WordML, WebArchive, HEIC and HEIF. On Windows and Linux, save those as DOCX, PDF or JPEG first. RTF and ODT use macOS conversion tools or calibre on Windows and Linux. Some legacy formats such as LIT, LRF, PML, RB, SNB, CHM, CBC or KFX require an optional local [calibre](https://calibre-ebook.com/) installation and a compatible converter. No converter can guarantee every edition.

## Keyboard shortcuts

| Action                                 | Shortcut              |
| -------------------------------------- | --------------------- |
| Add books                              | ⌘O                    |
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

Folio stores the catalog, settings, progress, notes, recognized text and chats in `Folio.sqlite3`. The `Books` folder next to it holds imported files and reading copies.

| System | Library folder |
| --- | --- |
| macOS | `~/Library/Application Support/Folio Reader` |
| Windows | `%APPDATA%\Folio Reader` |
| Linux | `$XDG_CONFIG_HOME/Folio Reader` or `~/.config/Folio Reader` |

To back up the library, quit Folio and copy the entire **Folio Reader** folder. It can contain private text and images. It is local and is not separately encrypted by Folio.

For a portable copy of annotations, open **Notes** and choose **Export**. Filters apply to the export. For a conversation, use **Chat history → Export current chat…**. Both produce Markdown, including saved pictures.
