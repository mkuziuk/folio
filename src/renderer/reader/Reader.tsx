import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { Book } from '../../shared/model'
import { errorMessage } from '../../shared/model'
import { openSource } from '../books'
import type { BookSource, PasswordRequest } from '../books/types'
import { useApp } from '../state'
import { Busy, Modal } from '../components/UI'
import { ReadingRoom } from './Room'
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

export default function Reader({ book }: { book: Book }) {
  const { closeBook } = useApp()
  const [source, setSource] = useState<BookSource>()
  const [password, setPassword] = useState<Password>()
  const [issue, setIssue] = useState('')
  const initial = useRef(book)
  useEffect(() => {
    const controller = new AbortController()
    let ended = false,
      loaded: BookSource | undefined,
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
    openSource(initial.current, prompt, controller.signal)
      .then((result) => {
        if (ended) result.dispose()
        else {
          loaded = result
          setSource(result)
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
      if (!loaded) controller.abort()
      loaded?.dispose()
    }
  }, [closeBook])
  if (source) return <ReadingRoom book={initial.current} source={source} />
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
