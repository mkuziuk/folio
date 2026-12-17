export function PageNumbering({
  labels,
  change,
}: {
  labels: boolean
  change: (useLabels: boolean) => void
}) {
  return (
    <div className="segments numbering" role="group" aria-label="Page numbering">
      {['PDF pages', 'Page labels'].map((name, index) => {
        const active = labels === (index === 1)
        return (
          <button
            key={name}
            type="button"
            className={active ? 'selected' : ''}
            aria-pressed={active}
            onClick={() => change(index === 1)}
          >
            {name}
          </button>
        )
      })}
    </div>
  )
}
