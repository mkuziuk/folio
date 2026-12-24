import { isMac, newChatShortcut, shortcutLabel } from '../platform'
import { BookOpen, ChevronRight, Monitor, Moon, Sun } from 'lucide-react'
import { appScaleRange, chatFontRange, defaultSettings, type Appearance } from '../../shared/model'
import { useApp } from '../state'
import { SizeControl, Modal, Row, Segment, Toggle } from './UI'
import { useState } from 'react'
import { UpdateRow } from './Updates'
import { SyncRow } from './LibrarySync'

export function Preferences({
  onClose,
  onGuide,
  onUpdate,
  onSync,
}: {
  onClose: () => void
  onGuide: () => void
  onUpdate: () => void
  onSync: () => void
}) {
  const {
    library: { settings },
    configure,
  } = useApp()
  return (
    <Modal title="Settings" className="preferences" onClose={onClose}>
      <Row label="App appearance">
        <Segment<Appearance>
          label="App appearance"
          value={settings.appearance}
          options={[
            { value: 'light', label: 'Light', icon: <Sun size={15} /> },
            { value: 'dark', label: 'Dark', icon: <Moon size={15} /> },
            { value: 'system', label: 'System', icon: <Monitor size={15} /> },
          ]}
          onChange={(appearance) => configure({ appearance })}
        />
      </Row>
      <Row label="App scale" description="Resize the whole app on this computer.">
        <SizeControl
          label="App scale"
          value={settings.appScale}
          {...appScaleRange}
          unit="%"
          shortcuts
          reset={defaultSettings.appScale}
          onChange={(appScale) => configure({ appScale })}
        />
      </Row>
      <Row
        label="Show titles and authors"
        description="Display book details below each cover on the shelf."
      >
        <Toggle
          label="Show titles and authors"
          checked={settings.showMetadata}
          onChange={(showMetadata) => configure({ showMetadata })}
        />
      </Row>
      <SyncRow onOpen={onSync} />
      <UpdateRow onOpen={onUpdate} />
      <SampleAction onClose={onClose} />
      <Row
        label="Tablet writing (preview)"
        description="Write on any note and switch notes from either screen. Pair on trusted Wi-Fi. This computer serves the tablet page over local HTTP."
      >
        <Toggle
          label="Tablet writing"
          checked={settings.tabletWriting}
          onChange={(tabletWriting) => configure({ tabletWriting })}
        />
      </Row>
      <h3>Reading companion</h3>
      <Row
        label="Chat font size"
        description="Applies to questions and Codex replies in every book."
      >
        <span
          className="chat-size-sample"
          style={{ fontSize: settings.chatFontSize }}
          aria-hidden="true"
        >
          Aa
        </span>
        <SizeControl
          label="Chat font size"
          value={settings.chatFontSize}
          {...chatFontRange}
          reset={defaultSettings.chatFontSize}
          onChange={(chatFontSize) => configure({ chatFontSize })}
        />
      </Row>
      <Row
        label="Search the open book"
        description="Let Codex find passages and view pages. Turning this off disables book lookups. Folder and computer access are separate choices in chat."
      >
        <Toggle
          label="Search the open book"
          checked={settings.allowBookSearch}
          onChange={(allowBookSearch) => configure({ allowBookSearch })}
        />
      </Row>
      <div className="privacy-note">
        Books, notes and chats stay on this device unless you turn on library sync. Sending a
        question shares its context through your signed-in Codex CLI. Full access permits commands
        and file changes outside Rillo. New chats in this book start with the current chat’s access
        setting. Reading works offline.
      </div>
      <button className="help-link" onClick={onGuide}>
        <BookOpen size={17} /> Guide & keyboard shortcuts <span className="grow" />
        <ChevronRight size={15} />
      </button>
    </Modal>
  )
}
const shortcuts = [
  ['Add books', '⌘ O'],
  ...(!isMac ? [['Add a folder of books', '⇧ ⌘ O']] : []),
  ['Create a folder', '⇧ ⌘ N'],
  ['Search library or book', '⌘ F'],
  ['Back to library', '⌘ L'],
  ['Turn a page', '←   →'],
  ['Go to page', '⌘ G'],
  ['App settings', '⌘ ,'],
  ['Reading settings', '⇧ ⌘ A'],
  ['Increase or decrease app scale', '⌘ +   ⌘ −'],
  ['Reset app scale', '⌘ 0'],
  ['Table of contents', '⇧ ⌘ T'],
  ['Bookmark a page', '⌘ D'],
  ['Add note', '⌘ N'],
  ['Notes and highlights', '⇧ ⌘ H'],
  ['Switch between editing and reading a note', '⌘ E'],
  ['Save a note', '⌘ ↩'],
  ['Select an area', '⇧ ⌘ X'],
  ['Ask Codex', '⌘ J'],
  ['New Codex chat', newChatShortcut.label],
  ['Quote selected reply text', '⌘ ↩'],
  ['Hide or show reader controls', 'F'],
  ['Close panel or selection', 'Esc'],
]
export function Guide({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Reading with Rillo" className="preferences guide" onClose={onClose}>
      <p>
        Drop books onto the shelf or a folder in the sidebar. Drag folders up or down to reorder
        them. Drop a cover on All books to move it out of a folder. Use {isMac ? '⌘' : 'Ctrl'} or
        Shift to select several books. Choose Manual order in Sort books to return to your own
        arrangement.
      </p>
      <p>
        Click a book to read it. Select words to highlight, add a note, or ask Codex. Right-click a
        paragraph to select it. Click an illustration or use Select area for a diagram or scan. Zoom
        in to ask about a detail.
      </p>
      <p>
        Use App scale in Settings to resize the whole window’s contents. Click the percentage to
        return to 100%. Use Aa to adjust the page and turn on Customize for this book to keep
        changes just for this title.
      </p>
      <p>
        On a zoomed PDF, pan to an edge and swipe again to turn the page. Click the lock beside zoom
        to keep your horizontal position while swiping between pages.
      </p>
      <p>
        Drag the chat divider left to fill the window. Double-click it to restore the usual width.
        Chat font size in Settings applies to every book.
      </p>
      <p>
        Notes use Markdown. Type $x^2$ for inline math or $$x^2$$ for a display equation. The
        formula updates below your cursor. Click it later to edit it again, or choose Read for a
        full preview. In chat and Read mode, click a display equation to enlarge it. To put a page
        note on a different page, edit the page number above the note.
      </p>
      <p>
        Choose Canvas in a note to draw, highlight, add text, paste an image or plot a function like
        sin(x). Use the three lines beside the color dot to set the width of a tool or a selected
        stroke. Select an object to move or resize it. Double-click text or a plot to edit it. Hold
        Space and drag to pan. Press 0 to fit the drawing. With Full access on, Codex can create or
        edit a canvas note too.
      </p>
      <p>
        On trusted Wi-Fi, turn on Tablet writing in Settings. Choose Write on tablet in any note or
        tap the tablet icon beside Add note after selecting text or an image. Scan the code and
        check that the numbers match before allowing access to this book’s canvases and clippings.
        Choose Write on tablet again or tap the tablet’s page label to switch notes. Scroll
        vertically with one finger. Tap the hand to draw with a finger and scroll with two. Tap the
        lock beside the zoom percentage to move sideways or pinch to zoom. Choose Shared canvas to
        edit on the computer. Back to book keeps the session open.
      </p>
      <p>
        Paste a screenshot into chat, drop a document there, or choose + → Attach files. Select part
        of a reply and click Quote in chat to ask a follow-up. With Full access on, select a heading
        and ask Codex to move an existing note to it.
      </p>
      <p>
        Drag the left edge of chat to make room for a long equation or fill the window. Double-click
        the divider to reset its width. Rillo remembers your shelf, each book’s chat, and whether
        you left Contents, Bookmarks or Notes open.
      </p>
      <p>
        Choose Settings → Library Sync to keep a complete offline copy on another computer. Connect
        the same account there and request approval or enter your recovery key. Keep the key outside
        the sync folder. Codex access stays on each computer.
      </p>
      <h3>Keyboard shortcuts</h3>
      <div className="key-list">
        {shortcuts.map(([name, key]) => (
          <div key={name}>
            <span>{name}</span>
            <kbd>{shortcutLabel(key)}</kbd>
          </div>
        ))}
      </div>
      <h3>Supported files</h3>
      <p>
        EPUB, PDF, MOBI, AZW, AZW3, AZW4, FB2, FB3, DjVu, comic archives, PalmDOC, TCR, zipped
        books, Markdown, HTML, Word, ODT, RTF, plain text, and images including multi-page TIFF.
        Some older formats need calibre. Books with DRM need an unlocked edition.
      </p>
    </Modal>
  )
}

function SampleAction({ onClose }: { onClose: () => void }) {
  const { library, replace, error, alert, opened } = useApp()
  const count = library.books.filter((b) => b.starter).length
  const [confirm, setConfirm] = useState(false)
  const reset = async (show: boolean) => {
    try {
      replace(await window.rillo.resetSamples(show))
      alert(show ? 'Starter books added' : 'Starter books removed')
      onClose()
    } catch (e) {
      error(e)
    }
  }
  return (
    <div className="setting-row">
      <div className="grow">
        <div>Starter books</div>
        <p>
          {confirm
            ? 'Their notes, progress, and chats will also be removed. Your imports will stay.'
            : count
              ? count +
                ' included ' +
                (count === 1 ? 'classic' : 'classics') +
                ' from Standard Ebooks.'
              : 'Add the collection of ten classics to your library.'}
        </p>
      </div>
      {confirm ? (
        <div className="row">
          <button className="btn toned" onClick={() => setConfirm(false)}>
            Cancel
          </button>
          <button className="btn destructive" onClick={() => void reset(false)}>
            Remove
          </button>
        </div>
      ) : (
        <div className="row">
          {count < 10 && (
            <button className="btn toned" onClick={() => void reset(true)}>
              {count ? 'Restore' : 'Add'}
            </button>
          )}
          {count > 0 && (
            <button
              disabled={!!opened?.starter}
              title={opened?.starter ? 'Return to the library to remove this book' : undefined}
              className="btn toned"
              onClick={() => setConfirm(true)}
            >
              Remove
            </button>
          )}
        </div>
      )}
    </div>
  )
}
