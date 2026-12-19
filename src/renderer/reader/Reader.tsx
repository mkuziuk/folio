import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { Book } from '../../shared/model'
import { errorMessage } from '../../shared/model'
import type { PasswordRequest } from '../books/types'
import type { RecentBook } from './recentBook'
import { useApp } from '../state'
import { Busy, Modal, useCurrent } from '../components/UI'
import './reader.css'

interface Password {
  incorrect: boolean
  answer: (value: string | null) => void
}
function PasswordDialog({ request }: { request: Password }) {
  const [value, setValue] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <Modal title="Unlock PDF" initial={field} onClose={() => request.answer(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          request.answer(value)
        }}
      >
        <input
          className="field"
          placeholder="Password"
          aria-label="PDF password"
          type="password"
          autoComplete="off"
          ref={field}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {request.incorrect && (
          <div className="error-text">That password didn’t work. Please try again.</div>
        )}
        <div className="actions">
          <button type="button" className="btn toned" onClick={() => request.answer(null)}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!value}>
            Unlock
          </button>
        </div>
      </form>
    </Modal>
  )
}

// Start the book and room imports together. Keeping this small loading view
// available with the shelf avoids delaying the first file read behind a
// Suspense fallback, without loading every reader dependency on app launch.
async function loadBook(
  book: Book,
  prompt: PasswordRequest,
  signal: AbortSignal,
  recent: RecentBook,
) {
  const [{ openSource }, { ReadingRoom }] = await Promise.all([
    import('../books'),
    import('./Room'),
  ])
  signal.throwIfAborted()
  const source = recent.take(book) ?? (await openSource(book, prompt, signal))
  return { book, source, Room: ReadingRoom }
}

export default function Reader({ book, recent }: { book: Book; recent: RecentBook }) {
  const { closeBook } = useApp()
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadBook>>>()
  const [password, setPassword] = useState<Password>()
  const [issue, setIssue] = useState('')
  const current = useCurrent(book)
  // Swap only the page source. Remounting the room would stop the answer,
  // clear the permission grant and close the chat that requested the edit.
  useEffect(
    () => () => {
      if (!loaded) return
      if (current.current.editId !== loaded.book.editId) loaded.source.dispose()
      else recent.release(loaded.book, loaded.source)
    },
    [loaded, recent, current],
  )
  useEffect(() => {
    const initial = current.current
    const controller = new AbortController()
    let ended = false,
      ready = false,
      pending: Password | undefined
    const prompt: PasswordRequest = (incorrect) =>
      new Promise((resolve) => {
        if (ended) {
          resolve(null)
          return
        }
        pending = {
          incorrect,
          answer: (value) => {
            pending = undefined
            if (!ended) setPassword(undefined)
            resolve(value)
          },
        }
        setPassword(pending)
      })
    loadBook(initial, prompt, controller.signal, recent)
      .then((result) => {
        if (ended) result.source.dispose()
        else {
          ready = true
          setLoaded(result)
        }
      })
      .catch((e) => {
        if (ended) return
        if (errorMessage(e) === 'Opening cancelled.') closeBook()
        else setIssue(errorMessage(e))
      })
    return () => {
      ended = true
      pending?.answer(null)
      if (!ready) controller.abort()
    }
  }, [closeBook, book.editId, current, recent])
  if (loaded && !issue && !password)
    return <loaded.Room book={loaded.book} source={loaded.source} />
  return (
    <main className="loading-view opening">
      <div className="opening-head drag-region">
        <button className="btn" onClick={closeBook}>
          <ArrowLeft size={17} />
          Library
        </button>
      </div>
      {issue ? (
        <>
          <h2>Couldn’t open this book</h2>
          <p>{issue}</p>
          <button className="btn toned" onClick={closeBook}>
            Return to Library
          </button>
        </>
      ) : password ? (
        <PasswordDialog request={password} />
      ) : (
        <>
          <Busy size={22} />
          <p>Opening {book.title}…</p>
        </>
      )}
    </main>
  )
}
