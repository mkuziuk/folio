import { memo, useState } from 'react'
import { coverURL, type Book } from '../../shared/model'
import { cx } from '../components/UI'

const swatches = [
  ['#25434a', '#f0d7a2'],
  ['#7a322c', '#f9e3be'],
  ['#e8d8ba', '#783522'],
  ['#364464', '#edd4a1'],
  ['#405d47', '#f0e2bd'],
  ['#b65532', '#fff1cb'],
  ['#50344c', '#f5d6b0'],
  ['#253347', '#c9dfeb'],
  ['#d7c6a2', '#213c43'],
  ['#5d655b', '#fff5dc'],
]

// Small original printer's ornaments for editions that have no artwork.
// Use a stable part of the book hash, so covers never change when reordered.
const stamps = [
  <g key="water">
    <circle cx="32" cy="13" r="8" fill="currentColor" stroke="none" />
    <path d="M7 25h50M11 29h42M17 33h30M24 37h16M2 21h60" />
  </g>,
  <g key="peaks">
    <circle cx="42" cy="10" r="5" fill="currentColor" stroke="none" />
    <path d="m3 32 17-21 7 9 6-7 11 14 6-7 11 12zM12 32l14-17M20 32l13-16M34 32l5-7M43 32l7-9" />
  </g>,
  <g key="orbit">
    <circle cx="32" cy="20" r="12" />
    <circle cx="32" cy="20" r="8" fill="currentColor" stroke="none" />
    <ellipse cx="32" cy="20" rx="26" ry="5" transform="rotate(-24 32 20)" />
    <path d="M12 8h6M15 5v6M47 31h5M49.5 28.5v5" />
  </g>,
  <g key="compass">
    <circle cx="32" cy="20" r="13" />
    <path d="m32 1 3 16 16 3-16 3-3 16-3-16-16-3 16-3Z" fill="currentColor" stroke="none" />
    <path d="M21 9l22 22M21 31 43 9" />
  </g>,
  <g key="leaf">
    <path d="M19 36C25 24 33 12 46 5M24 27C18 23 19 14 27 9Q30 18 24 27ZM29 20C28 11 35 5 41 4Q38 14 29 20ZM27 25Q40 13 48 18Q38 29 27 25ZM22 32Q32 26 41 31Q31 39 22 32Z" />
  </g>,
]

function TypeCover({ book, color }: { book: Book; color: string }) {
  // Reserve height for whole lines, including in the compact list view.
  const length = Array.from(book.title).length
  const size =
    length < 11
      ? 18
      : length < 20
        ? 16
        : length < 29
          ? 14
          : length < 41
            ? 12.2
            : length < 54
              ? 11
              : length < 74
                ? 9.8
                : 8.6
  const stamp = stamps[parseInt(book.id.slice(-4, -2), 16) % stamps.length]
  return (
    <div className="type-cover" style={{ color }}>
      <span className="cover-ornament" aria-hidden="true">
        <i />
        <svg
          viewBox="0 0 64 40"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {stamp}
        </svg>
        <i />
      </span>
      <strong dir="auto" style={{ fontSize: size + 'cqw', WebkitLineClamp: Math.floor(70 / size) }}>
        {book.title}
      </strong>
      <span dir="auto">{book.author || book.extension.toUpperCase()}</span>
    </div>
  )
}

export const Cover = memo(function Cover({
  book,
  plain = false,
  preview,
}: {
  book: Book
  plain?: boolean
  preview?: string
}) {
  const [broken, setBroken] = useState('')
  const url = preview ?? coverURL(book)
  const [backgroundColor, color] = swatches[parseInt(book.id.slice(-2), 16) % swatches.length]
  return (
    <div className={cx('cover', plain && 'plain')} style={{ backgroundColor }}>
      {(preview || book.cover) && broken !== url ? (
        <img alt="" src={url} draggable={false} onError={() => setBroken(url)} loading="lazy" />
      ) : (
        <TypeCover book={book} color={color} />
      )}
    </div>
  )
})
