# Rillo reading guide

Press **⌘/** on macOS or **Ctrl+/** on Windows and Linux for the in-app guide. Throughout this guide, use **Ctrl** for **⌘**, **Shift** for **⇧** and **Enter** for **Return** on Windows and Linux.

1. **Add a book.** Click **Add books** or drag files or a folder onto the shelf. On Windows and Linux, **Ctrl+Shift+O** opens the folder picker. **Open With → Rillo** imports a document and opens it in the reader. Rillo works with a local copy. Moving the original later will not affect your place. During a folder import, **Stop** keeps books already added and discards unfinished copies.
2. **Arrange your [shelf](library.png).** [Drag a cover onto a folder](library.webp), **New folder** or **Favorites** in the sidebar. Drop it on **All books** to move it out of its folder. Hold **⌘** or **Shift** to select several books. Drag folders up or down to reorder them. Right-click a cover to edit its details, save a copy, mark it finished or remove it.
3. **Click a cover.** Use the arrow keys, the outer margins or the controls at the bottom. Click the page number to jump. Open **Contents**, **Bookmarks** or **Notes** over the page. Your text size, line breaks and zoom stay the same. Choose an entry to jump there, click outside the panel or press **Esc**. Rillo remembers the tab and whether you left it open for each book.
4. **Make the page yours.** In [**Aa**](settings.png), try Single page, Two pages or Scroll. Choose a paper color, brightness, typeface, spacing or width. Turn on **Customize for this book** first to keep its settings separate. A narrow window automatically fits one page.
5. **Come back to a passage.** Select words or right-click a paragraph. Choose a highlight color, add a note or ask Codex. Click a highlight to edit it. A footnote opens in place. Following a link, search result or citation gives you a way back.

Use **Sort books** in the toolbar to order by title, author, progress, date added or last opened. Choose **Manual order** to return to your own arrangement. Drag a cover between books to change it. The same menu lets you find books that are **Finished** or **Not in a folder**.

Use **⌘F** or **/** to search the current view. In the library, type a title or author and press **Return** to open the first match. In a book, search temporarily replaces navigation. Press **Esc** to clear the search.

Rillo reopens the last shelf folder or filter at your previous scroll position. If you delete the folder, Rillo returns to **All books**. Search queries, selections and open menus are temporary.

In an illustrated EPUB, **…** in place of the page count means Rillo is measuring the remaining chapters. You can already read and turn pages. Rillo remembers page measurements for recent layouts on this device. Changing the text size or window width can change the page count.

New libraries start empty. Choose **Settings → Starter books → Add** to try ten complete classics. You can remove them from the same place. Removing a book also deletes its progress, notes and conversations on this computer and any [synced computers](#sync-across-computers). Your original files stay in place.

## Zoom in on an illustration

Double-click an image in a chapter, or click it once and choose **Zoom**. You can also pinch out or use **Ctrl + scroll** over the image. Your text size and reading position stay the same. If the picture links somewhere, click once and choose **Open link** to follow it.

In the viewer, scroll or press **+** and **−** to zoom. Drag to move around or use the arrow keys. Press **0** to fit the image and **Esc** to return to the book. **Ask about detail** attaches just the part in view to your next Codex message.

For PDFs, scanned pages, comics and standalone images, use the page zoom controls at the bottom of the reader.

## Markdown notes and formulas

Press **⌘N** to write a page note, or select a passage and choose **Add note**. Use the toolbar to format a selection. The **Σ** button wraps an expression in dollar signs.

To choose a different page, edit the number above a page note and press **Return** to keep typing. Save to move the note. Your reading position stays put. For PDFs, enter the page’s position in the file, starting at 1. Rillo also shows the printed label when available. Moving a saved Codex answer keeps its original citations. Notes on a passage or an image stay attached to that selection.

- Type `$x^2$` for inline math or `$$x^2$$` for a display equation. You can also put the two `$$` fences on separate lines. The result appears under the expression as you edit it. Move away to see the typeset formula in the text, then click it to edit again.
- **Read** shows the full note with tables, lists, links, code blocks and equations. **⌘E** switches between Read and Edit. Save from either view with **⌘Return**. Notes and exports keep the Markdown source.
- In **Notes**, click the note text to read it. Click its page or excerpt to return to the book. A saved Codex answer is an editable copy independent of the conversation.
- Chat, notes and Markdown books also accept `\(…\)` and `\[…\]`. In chat or Read, click a display equation to enlarge it or copy its LaTeX. Scroll vertically over a formula to keep reading. If a formula is wider than its column, scroll sideways to see the rest.

## Canvas notes

Open **Notes → Add canvas note** or press **⌘N** and choose **Canvas**. You can keep a sketch and a Markdown explanation together. **Read** shows both. Click the drawing to edit it again.

![A canvas note with a hand-annotated sine graph from Active Calculus and a plot of the gap between sine and its tangent](canvas-notes.png)

[Watch the canvas demo](canvas-notes.webp) · [Figure source and license](credits.md#readme-demos)

- **Pen** (P) and **Highlighter** (H) draw freehand. Hold **Shift** for a straight line. Choose a color from the dot at the end of the toolbar. **Eraser** (E) removes strokes while leaving labels, images and plots in place.
- **Stroke thickness** is the three-line button beside the color dot. Choose a preset or drag the slider. Rillo remembers separate pen, highlighter, line, arrow and eraser sizes for each book on the computer and on the tablet. To change one existing stroke, select it first. Your tool’s usual width stays the same.
- **Line** (L) and **Arrow** (A) draw straight segments. The arrowhead lands where you release. Hold **Shift** to snap to horizontal, vertical or 45° diagonals. Press **V** and select the line or arrow. Drag an end to redirect it, or drag the middle to move it.
- **Text box** (T) places a label where you click. Press **Shift-Return** for a new line and **Return** to finish. **Escape** cancels the text edit.
- **Insert image** (I) opens the file picker. You can also paste a screenshot or drop an image onto the canvas. For a diagram in a book, use **Select area → Add note → Canvas → Draw on clipping**. The original clipping stays available under **Show clipping** in Read.
- **Plot function** (G) previews a function of x. Try `sin(πx/6)`, `x²` or `exp(-x^2)`. Set the x range and choose **Plot**. Angles use radians. The curve is sampled, so zoom in on a narrow x range to check detail.
- **Select and move** (V) lets you drag an object or resize it by the corner. Double-click a label or plot to edit it. Use the arrow keys to nudge the selection or **Delete** to remove it. **⌘Z** undoes a change and **⇧⌘Z** redoes it.
- Hold **Space** and drag to pan. Use **+** and **−** to zoom or **0** to fit the drawing. **⌘Return** saves the note. Markdown exports include a picture of the whole canvas.

To discuss a sketch, attach it with **+ → Notes & bookmarks** using an image-capable model. With [Full access](#what-gets-shared) enabled, ask “Make a canvas note on this page with a plot of x² from −3 to 3.” Then try “Add a label and draw an arrow from it to the minimum of the same plot.” You can drag either end of the arrow yourself. Codex can also use a screenshot attached to your question.

### Write on a tablet (preview)

Turn on **Settings → Tablet writing** and put both devices on the same trusted private network. Rillo hosts the tablet page on your computer. An iPad or Android tablet needs only a browser. No account or internet connection is required.

1. Open a canvas in **Notes** and choose **Write on tablet**. To start fresh, choose **Add canvas note**. To start from a diagram, use **Select area → Write on tablet**.
2. Scan the code or use **Copy pairing link**. Check that the six digits match on both screens. **Allow tablet** gives this tab access to the canvas notes in the open book. **Save and allow** also saves your draft or selected clipping.
3. Draw on either screen. Tap the hand to draw with a finger. Use two fingers to move and zoom. Rillo remembers the pen and highlighter colors and the finger setting for each book. On a small phone, tap **More drawing tools** for lines, arrows, text, pictures and plots.

**Keep reading while you write.** Choose **Shared canvas** on the computer to edit the same objects as the tablet. **Back to book** returns to the textbook. Turning pages, switching focus and closing the canvas leave the same note on the tablet. **Select area → Add to p. …** sends a clipping to that note.

**Change notes on either screen.** Tap the page label on the tablet or the arrow beside **Shared canvas** on the computer. Choose a thumbnail or **New canvas on p. …**. You can also open a canvas from the book’s Notes panel. Both screens switch after the current edit finishes. The book stays on your reading page. A new blank canvas becomes a saved note with its first edit.

[Watch pairing and handwriting](tablet-writing.webp) · [Tablet drawing tools](tablet-ink.png) · [Canvas note picker](tablet-notes.png) · [Figure source and license](credits.md#readme-demos)

**Finish or reconnect.** Wait for **Saved to computer**. Choose **End session** in the tablet’s note picker or the computer’s shared canvas. Leaving the book or turning off tablet writing also ends access. During a brief disconnect, waiting edits stay in the open tab. Reconnect within five minutes or tap the download icon to save a picture. Reloading or closing the tab can lose waiting edits.

**Use trusted Wi-Fi only.** The tablet can see canvas artwork, including labels, images and clippings, and browse thumbnails and page numbers for this book. The book file, accompanying Markdown, chats and other books stay on the computer. The initial page loads over local HTTP, so someone controlling the network could change it. Avoid public and shared networks.

If the invitation expires after two minutes, choose **New code**. If the link won’t open, check that the computer is awake, both devices can reach each other and the selected local address belongs to the right network. A guest network, VPN or firewall can block the connection.

## Ask about the book

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="reading-dark.png">
  <img src="reading.png" alt="Moby Dick beside an empty Codex conversation with Rillo curled up above the question field.">
</picture>

Press **⌘J**. The three menus below the question box select the **model**, **reasoning effort** and **speed** available from your Codex CLI. Switching models returns speed to Standard. Faster tiers can use more of your allowance. Replies appear a block at a time, keeping equations, lists and code readable as they arrive.

Open the **Settings** gear beside **Aa**, then use **Reading companion → Chat font size**. The size applies to the chat in every book. Click the number to restore the default of 14.

**Avoid spoilers** is on by default for each book. To let Codex look ahead, click **No spoilers** beside **Full access** and turn off **Avoid spoilers** in [**Book access**](book-access.png). Rillo remembers your choice for all chats in that book.

- **Copy a message.** Click the copy icon below your question or a Codex reply to copy the original text, including Markdown and LaTeX. Attachments stay in the chat.
- **Quote a reply.** Select words in a Codex reply and click **Quote in chat** or press **⌘Return**. This adds the excerpt to your draft without sending it. Click the quote to preview it, then choose **Show reply** to jump back to the original. You can quote several passages in one question.
- **Ask about the page.** Click its chip to preview the context. Pin it to refer back while turning pages. The **×** removes a reference.
- **Ask about a passage.** Select it and choose **Ask Codex**. With **Avoid spoilers** on, the exact selection still works across a page break or after the chat resizes the book. Later page lookups remain blocked. Explicit references replace automatic current-page context. Use **+** to add the current page alongside them.
- **Compare passages without losing your place.** Choose **Search book** at the top or press **⌘F**. Use **Ask Codex** beside a match to attach its surrounding text. Click the reference to [preview the match](passage.png) before sending.
- **Annotate a heading.** Click **Full access** beside **+** for a trusted chat. Select the heading, choose **Ask Codex** and ask “Move the note you just saved to this selection.” Rillo keeps the note’s identity and text. You can also ask to highlight a specific phrase and attach a note, choose a color or add a note to an image or area. Attach an existing note from **+ → Notes & bookmarks** to ask for a change. If a heading occurs twice, specify which one.
- **Write notes and edit a book.** With Full access on, ask “Save the missing conditions as a note on this page” or “Correct this chapter in place.” Click **Note saved** to review the note. An in-place change refreshes the open book. **Undo edit** in the reply restores the previous version, even after restarting.
- **Keep both editions.** Ask for a separate copy, then choose **Open revision**. If an earlier chat reply already saved a revision, reopen the original book and that chat, enable Full access and ask “Apply your last saved revision to this book in place.” The earlier copy stays on the shelf.
- **Attach a screenshot or document.** Paste an image with **⌘V** in the message box, drop files over the chat, or use **+ → Attach files…**. This works with Full access off. Click the attached name to preview it. Pin it for follow-ups or reuse it from an earlier question. To include a book page too, use **+ → Current page**.
- **Compare a book with course notes.** Choose **+ → Connect folder… → Choose folder…** and select a course folder. Try “Compare the definition on this page with the lecture on Brownian motion in CU.” Below the reply, Rillo lists the files and PDF pages or text sections that Codex consulted. Click **×** beside the folder to disconnect.
- **Compare pages.** Choose **+ → Add pages…** and enter a number or range such as `12–14`. You can attach up to eight references, including saved notes and bookmarks.
- **Inspect a figure.** [Zoom in on an illustration](#zoom-in-on-an-illustration) or use **⇧⌘X** to [draw a box over a diagram or scan](select-area.webp). For a whole page, choose **+ → Add pages…** and turn on **Include page images**. Choose a model with image support.
- **Check the answer.** Click a page reference to return to the supporting passage. The book lookup menu under an answer shows which searches or pages were used. The bookmark button saves the answer as an editable note.
- **Follow up.** Pin references to keep them in view, or open a past reference and choose **Use in next question**. Conversations are grouped by book. Use the history button to switch, rename, export or delete them.

When you reopen a book, the chat panel returns to the way you left it. Rillo restores the selected conversation, unsent question, model, reasoning level, speed and whether to include the current page. In a book, **New chat** keeps the current model, reasoning level, speed, current-page choice and Full access setting. Each conversation has its own messages, draft and attachments. A new book starts with your last chosen model settings and Full access off. Chat width and **Search the open book** apply across books.

Close the panel to keep reading while Codex works. Leaving the book stops the question. You can return to the conversation and retry an interrupted reply. A reply can be wrong, so check the cited text.

### Explore an interactive graph

Open [*Notes on Diffy Qs*, Figure 8.8](https://www.jirka.org/diffyqs/diffyqs.pdf#page=367) and ask Codex “Can I change the angle in Figure 8.8 and see how much longer a swing takes?” You can try this with **Full access** off.

<picture>
  <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="interactive-graph-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="interactive-graph.png">
  <source media="(prefers-color-scheme: dark)" srcset="interactive-graph-dark.webp">
  <img src="interactive-graph.webp" alt="Moving the release angle slider beside Figure 8.8. The pendulum’s period increases by 0.77% at 20°, 7.32% at 60° and 15.79% at 85° compared with the small-angle prediction.">
</picture>

Drag the slider in the reply. Hover over the graph or use **Tab** to find **Enlarge visual**. Press **Esc** to return to the same angle. The enlarged view also offers **Copy HTML**.

Rillo saves the visual with the conversation. Reopening the book starts the graph at its original angle. **Save answer to Notes** keeps the written explanation. **Export current chat…** includes the HTML as a code block. [Example source and credits](credits.md#readme-demos).

### Try a diagram and a page lookup

Drag the five-page [Harbor Almanac](../output/pdf/Harbor-Almanac.pdf) onto the shelf. It’s a fictional field journal made for trying Rillo. On page 3, press **⇧⌘X**, draw a box around the three markers and their labels, and select **Ask Codex**. In **Book access**, leave **Search the open book** on and turn off **Avoid spoilers** so Codex can look up page 4. Try this question.

> Which of these markers is tallest? When did the keeper light the lamp on page 4? Check the book and cite both pages.

The eastern marker is tallest. Click **p. 4** in the answer to [check the time in the journal](citation.png). Page 3 is an image. Use **Recognize text** to highlight the field note below the diagram. On page 5, each log entry is a link back to its page.

![A live Codex reply using a selected diagram and a page lookup](example.png)

### What gets shared

Reading, search, highlights and scan recognition work locally. Opening the chat checks the CLI connection and reads the available models. Sending a question uses your signed-in Codex account. Rillo supplies the question, book title and author, current location, recent conversation text and attached passages or images. Page text is limited to 16,000 characters per reference.

Interactive visuals run in isolated HTML frames. Their scripts cannot access the network, your books or Rillo’s controls. Codex can check a visual before showing it. Image-capable models can see a snapshot of the visual alone. Follow-up questions include the visual’s title and the reply text.

Attaching a canvas shares a rendered image and a description of its objects, including labels and equations. In Full access, Codex can see layout descriptions for notes it saved in this conversation and notes you attach. After it draws, an image-capable model receives a preview of the saved result.

Under **Book access**, **Search the open book** lets Codex see chapter information and request relevant pages, searches and page images. Turn it off to disable those lookups. **Avoid spoilers** limits lookups to the visible and earlier pages. It also asks the model to avoid later events, although the model may already know the book. These settings apply to the next question. Start a new chat for a fresh conversation.

You can attach up to eight references, up to 32 MiB per file and 64 MiB combined. Rillo accepts common screenshot formats, unlocked PDFs, DOCX text, Markdown and UTF-8 files including TXT, TeX, JSON and CSV. DOCX formatting and embedded pictures are omitted. For a document, Codex receives a preview and can search or read further sections. It can inspect individual PDF pages as images with an image-capable model. The open book’s page limit is separate. Rillo stores sent attachments in the local conversation until you delete it. Unsent files and pins clear when you leave the book or switch chats.

A connected folder is read-only for this chat. Codex can request matching filenames and subfolder names, excerpts and individual PDF page images. Book spoiler limits apply only to the open book. Choose a folder whose contents you are comfortable sharing. Enable **Remember for this chat** to reconnect that same directory when you return. Otherwise leaving the book or changing conversations disconnects it. The **×** button disconnects and forgets the folder. Earlier replies and source labels stay in chat history.

Rillo looks for PDFs up to 32 MiB and UTF-8 text or Markdown files up to 2 MiB. It skips dotfiles and links. If a folder is large, choose a smaller subfolder. Reconnect to refresh the file list after adding or editing files.

**Full access** starts off in each book. Click the lock beside **+** to turn it on or off. Turning it on immediately replaces any connected folder. **New chat** inherits the current setting within that book. Earlier chats keep their own choices, including after a restart. There is no second confirmation. It lets Codex run commands, use the network, and read, change or delete files accessible to your account without further confirmation. Files and command output may be sent to Codex. Page limits and the book search switch only govern Rillo’s own lookups. They cannot constrain shell commands. Use this mode only for work and documents you trust.

Rillo imports its own copy of a book. When you ask Codex to update the open document, Rillo checks that the edited file opens and applies the change to that library entry. The title, chat, notes, reading position and shelf location stay with it. Page numbers and highlight positions can shift if the layout or text changes. Rillo retains the initial import and one undo step. For a direct edit to a file outside Rillo, specify its path. Back up important files first. A revised Markdown book keeps its imported illustrations. To replace the image files themselves, specify the original source folder. The ability to edit particular formats, including PDFs, depends on the tools available on your computer.

Click the active **Full access** button to revoke and forget the permission for this chat. Hiding the chat panel keeps the session open. Switching chats or leaving the book ends the active session. When you return to that conversation, Rillo issues fresh access if it was still enabled. Only notes saved by that chat or explicitly attached to it are listed for Codex to edit. Revoking access stops the active reply and discards the working copy. It cannot undo completed writes to external files.

Without Full access, Rillo starts the CLI with an ephemeral, read-only session, no command environment and the enabled reader tools. Rillo stores its own chat history locally. If the CLI is unavailable, you can still read. Check `codex login status` in a terminal and use `codex login` if needed, then select **Reconnect**. See the [Codex CLI guide](https://developers.openai.com/codex/cli/) for installation.

## Books, documents and scans

| Kind              | Supported inputs                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------- |
| E-books           | EPUB, Kobo EPUB, unpacked EPUB packages, compatible iBooks files, MOBI, AZW, AZW3, KF8, PRC, FB2, FB2.ZIP, FBZ and FB3 |
| Fixed pages       | PDF, compatible AZW4 Print Replica, DjVu, image-based fixed-layout EPUB and multi-page TIFF                            |
| Comics            | CBZ, CBR, CBT, CB7 and supported image archives in ZIP, RAR or 7z                                                      |
| Writing and notes | Markdown, TXT, HTML, XHTML, DOCX, DOC, RTF, ODT, WordML and WebArchive                                                 |
| Other books       | PalmDOC PDB, TCR, HTMLZ, TXTZ, ZHTML and ZIP collections                                                               |
| Pictures          | JPEG, PNG, GIF, WebP, BMP, AVIF, HEIC, HEIF and TIFF                                                                   |

**PDFs and scans.** Open a password-protected PDF with its password. Rillo does not save that password. Use the lower-right controls for zoom, fit and page rotation. When a PDF includes page labels, the footer shows both numbers. Choose **Page labels** in the page jump or **Add pages** to enter a label like `iv` or a range like `12–14`. Codex citations use the page positions in the file. To select words on a scan, choose **Recognize text**. For a whole document, open search and select **Recognize scanned pages**. Recognition runs locally with Apple Vision on macOS and bundled English and Russian Tesseract models on Windows and Linux. Rillo caches the results with the book. Check recognition against the page before relying on it.

**Markdown.** Open a `.md` file like any other book. Headings become chapters. Tables, fenced code, math, footnotes, checklists, front matter and local illustrations are supported. Include the parent folder when a note refers to pictures in a sibling folder. Rillo copies referenced local images within the selected folder and skips remote images, absolute paths and symlinks. You can also open a ZIP containing a Markdown manuscript and its illustrations. Files are read as snapshots. Reimport an edited document to keep a separate version.

**Compatibility.** Use DRM-free editions. Reflowable books adopt Rillo’s typography and page numbers can change with the layout. Interactive content, publisher scripts and some complex fixed layouts are unsupported. DOCX opens on all platforms. macOS also converts DOC, WordML, WebArchive, HEIC and HEIF. On Windows and Linux, save those as DOCX, PDF or JPEG first. RTF and ODT use macOS conversion tools or calibre on Windows and Linux. Some legacy formats such as LIT, LRF, PML, RB, SNB, CHM, CBC or KFX require an optional local [calibre](https://calibre-ebook.com/) installation and a compatible converter. No converter can guarantee every edition.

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
| Quote selected reply text              | ⌘Return               |
| Send a question or insert a line break | Return / Shift Return |
| Back to library                        | ⌘L                    |
| Close a panel or selection             | Esc                   |
| App settings                           | ⌘,                    |

## Sync across computers

Library Sync is optional. Each computer keeps a complete offline copy of every book, including edited editions, the available Undo step, folders, reading positions, notes, drawings, bookmarks and saved Codex chats with their drafts and sent attachments. For example, start a proof in *Active Calculus* on one laptop and open the same page, sketch and conversation on another. The computers can be online at different times.

### Set up the first computer

1. Choose **Settings → Library Sync → [Set Up Sync](library-sync.png)**. Check the estimated size and leave room for the full library on each computer and in your cloud account.
2. Choose one private location. If Koofr already syncs the suggested folder, choose **Use Koofr Folder**. To connect directly, enter your Koofr email and choose **Generate in Koofr**. Create a [separate app password for this computer](https://koofr.eu/help/koofr_with_webdav/which-password-to-use-when-connecting-via-webdav/), paste it into Rillo and choose **Connect Koofr**. The account password stays with Koofr.
3. For another service, choose **Other options → Custom WebDAV** and enter its HTTPS folder address, username and app password. Or choose **Other options → Choose a synced folder…** and select a private folder already synced in both directions. Rillo creates a `Rillo` subfolder. Keep the local [Folio Reader data folder](#keep-your-library) separate.
4. Choose **Show Recovery Key** and save the key in a password manager outside the synced folder. If you lose the key and all trusted computers, Rillo cannot unlock the cloud copy. Let the first sync finish before connecting the next computer. **Saved to folder** means Rillo finished writing locally. Check the cloud app has uploaded the folder too.

### Add another computer

Open **Set Up Sync** and connect the same location. Wait for the cloud app to download the existing `Rillo` folder if you use folder sync. Choose **Use recovery key** to unlock it immediately, or **Request Approval**. On a trusted computer, open **Settings → Library Sync → Manage Sync → Approve Computer** and enter the code shown by the new computer. Only approve computers you trust with your entire library. The code expires after 24 hours. Rillo checks for approval automatically.

Rillo merges any books already on the new computer. You can continue reading offline. If incoming changes affect the open book, return to the shelf to let Rillo apply them. If two computers change the same note, chat or edition offline, Rillo keeps both versions. A second reading position becomes a bookmark. A concurrent edit takes priority over a deletion.

### Timing and privacy

**Automatic** groups edits after about ten quiet seconds and checks for changes every five minutes while Rillo runs. It also checks on launch, on returning to the app and when leaving a book. **Manage Sync** offers five, fifteen or sixty minutes, **Manual**, **Sync Now** and **Pause Sync**. Rillo briefly tries to send pending automatic changes on quit. Before switching computers, choose **Sync Now** and wait for completion. If a computer goes offline or quits early, reopen Rillo and let it catch up.

Rillo encrypts files on your computer before sending them. The provider can see file sizes and timing. Rillo uses the operating system’s secure storage to protect the connection and recovery key. Without a secure keychain, save the key before starting and reconnect after each restart. Codex sign-in, Full access, connected folders, book access controls, update preferences and recognition caches stay on each computer. Text, pictures and interactive visuals saved in a chat travel with it. Tablet writing and drawing tool preferences stay on each computer.

**Disconnect** removes this computer’s connection and keeps both its local library and the shared copy. Rillo keeps an encrypted history on this computer so it can merge offline edits if you reconnect. To remove an old computer’s access, also revoke its app password or cloud session with the provider. A device that already has the files and key can still read them.

Synced deletions propagate to other computers. Encrypted history, including earlier file versions, can continue to use cloud space. Avoid editing individual sync files. Keep a separate [backup](#keep-your-library) before major changes.

## Keep your library

Rillo uses the same library as Folio. Keep the existing folder and database names. Rillo stores the catalog, settings, progress, notes, recognized text and chats in `Folio.sqlite3`. The `Books` folder next to it holds imported files and reading copies.

| System | Library folder |
| --- | --- |
| macOS | `~/Library/Application Support/Folio Reader` |
| Windows | `%APPDATA%\Folio Reader` |
| Linux | `$XDG_CONFIG_HOME/Folio Reader` or `~/.config/Folio Reader` |

To back up the library, quit Rillo and copy the entire **Folio Reader** folder. It can contain private text and images. It is local and is not separately encrypted by Rillo.

For a portable copy of annotations, open **Notes** and choose **Export**. Filters apply to the export. For a conversation, use **Chat history → Export current chat…**. Both produce Markdown, including saved pictures.
