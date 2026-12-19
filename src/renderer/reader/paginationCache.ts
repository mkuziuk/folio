// Only measurements. No document text, file paths, URLs or reading positions.
// Eviction, clearing site data and storage failures simply cost a fresh layout.
type Measurements = { spans: number[]; chapters: number[] }
type Record = Measurements & { key: string }
const name = 'folio.pagination.v1'
const capacity = 8

function records(): Record[] {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? '[]')
    if (Array.isArray(value))
      return value.filter((r) => typeof r?.key === 'string').slice(0, capacity)
  } catch {
    // The local cache is optional.
  }
  return []
}

export function readPagination(key: string, sections: number, chapters: number, unit: number) {
  const saved = records().find((r) => r.key === key)
  if (!saved) return
  const valid = (values: number[], length: number, limit: number) =>
    Array.isArray(values) &&
    values.length === length &&
    values.every((n) => Number.isSafeInteger(n) && n > 0 && n <= limit)
  if (!valid(saved.spans, sections, 32_000_000)) return
  const pages = Math.ceil(saved.spans.reduce((a, b) => a + b, 0) / unit)
  if (pages <= 100_000 && valid(saved.chapters, chapters, pages)) return saved
}

export function savePagination(key: string, measurements: Measurements) {
  const record = { key, ...measurements }
  if (record.spans.length + record.chapters.length > 8192) return
  try {
    const others = records().filter((r) => r.key !== key)
    localStorage.setItem(name, JSON.stringify([record, ...others].slice(0, capacity)))
  } catch {
    // Quota or access denied. Reading must still work.
  }
}
