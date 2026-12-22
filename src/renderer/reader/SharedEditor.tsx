import { useRef, type ReactNode } from 'react'
import { SharedCanvas, type CanvasHandle } from '../canvas/CanvasEditor'
import { BookOpen } from 'lucide-react'
import { Modal, IconButton } from '../components/UI'
import { useApp } from '../state'
import type { SharedNote } from './tabletSession'

export default function SharedEditor({
  session,
  close,
  children,
  readText,
}: {
  session: SharedNote
  close: () => void
  readText: () => void
  children: ReactNode
}) {
  const { error } = useApp()
  const ref = useRef<CanvasHandle>(null)
  return (
    <Modal
      title="Shared canvas"
      className="tablet-mirror"
      hideClose
      onKeyDown={(e) => e.stopPropagation()}
      onEscapeKeyDown={(e) => {
        if (ref.current?.escape()) e.preventDefault()
      }}
      onClose={() => {
        if (!session.writing) close()
      }}
      headingActions={
        <>
          {children}
          {session.mark.note && (
            <IconButton
              label="Read note text"
              disabled={session.changing || session.pending}
              onClick={readText}
            >
              <BookOpen size={17} />
            </IconButton>
          )}
          <span className="grow" />
          <span className="shared-status" role="status">
            {session.changing
              ? session.writing
                ? 'Finish editing to switch…'
                : 'Waiting for the tablet…'
              : session.pending
                ? 'Saving…'
                : session.offline
                  ? 'Tablet offline'
                  : session.mark.canvas
                    ? 'Saved on this computer'
                    : 'Connected'}
          </span>
          <button
            className="text-btn"
            disabled={session.changing}
            onClick={() => void session.end().catch(error)}
          >
            End session
          </button>
          <button
            className="btn toned"
            onClick={() => {
              if (!session.writing) close()
            }}
          >
            Back to book
          </button>
        </>
      }
    >
      <SharedCanvas
        ref={ref}
        key={session.mark.id}
        image={session.mark.image}
        live={{
          drawing: session.drawing,
          paused: session.changing,
          writing: (busy) => session.setWriting(busy),
          edit: (action) => session.edit([action]),
        }}
      />
    </Modal>
  )
}
