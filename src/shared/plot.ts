/** A small, bounded arithmetic grammar. Expressions from notes and chat never run as code. */
type Formula = (x: number) => number
const functions = new Map<string, Formula>([
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['asin', Math.asin],
  ['acos', Math.acos],
  ['atan', Math.atan],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['exp', Math.exp],
  ['ln', Math.log],
  ['log', Math.log],
  ['log10', Math.log10],
  ['floor', Math.floor],
  ['ceil', Math.ceil],
  ['round', Math.round],
])
const superscript = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const invalid = 'Use a function of x, like sin(x) or x^2.'

export function compilePlot(expression: string): Formula {
  if (typeof expression !== 'string' || expression.length > 140) throw new Error(invalid)
  const source = expression
    .toLowerCase()
    .trim()
    .replace(/^y\s*=\s*/, '')
    .replace(/[·×⋅]/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√/g, 'sqrt')
    .replace(/\*\*/g, '^')
    .replace(
      /⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,
      (s) => '^(' + Array.from(s, (c) => (c === '⁻' ? '-' : superscript.indexOf(c))).join('') + ')',
    )
  const lexer = /\s*(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|log10|pi|x|[a-z]+|[()+*/^-])/y
  const tokens: string[] = []
  while (lexer.lastIndex < source.length) {
    const next = lexer.exec(source)
    if (!next || tokens.length >= 100) throw new Error(invalid)
    tokens.push(next[0].trim())
  }
  let index = 0
  const take = (token: string) => {
    if (tokens[index] !== token) return false
    index++
    return true
  }
  function group(): Formula {
    if (!take('(')) throw new Error('Use parentheses, for example sin(x).')
    const inner = sum()
    if (!take(')')) throw new Error('Check the parentheses in the expression.')
    return inner
  }
  function primary(): Formula {
    if (take('x')) return (x) => x
    if (take('pi')) return () => Math.PI
    if (take('e')) return () => Math.E
    if (tokens[index] === '(') return group()
    const token = tokens[index++]
    const fn = functions.get(token)
    if (fn) {
      const arg = group()
      return (x) => fn(arg(x))
    }
    const value = Number(token)
    if (!Number.isFinite(value)) throw new Error(invalid)
    return () => value
  }
  function power(): Formula {
    if (take('-')) {
      const term = power()
      return (x) => -term(x)
    }
    if (take('+')) return power()
    const base = primary()
    if (!take('^')) return base
    const exponent = power()
    return (x) => base(x) ** exponent(x)
  }
  function product(): Formula {
    let result = power()
    while (index < tokens.length) {
      const divide = take('/')
      // Allow implicit multiplication in 2x, 2(x+1), x sin(x) and (x+1)(x-1).
      if (!divide && !take('*') && !/^[a-z(]/.test(tokens[index])) break
      const left = result,
        right = power()
      result = divide ? (x) => left(x) / right(x) : (x) => left(x) * right(x)
    }
    return result
  }
  function sum(): Formula {
    let result = product()
    while (index < tokens.length) {
      const subtract = take('-')
      if (!subtract && !take('+')) break
      const left = result,
        right = product()
      result = subtract ? (x) => left(x) - right(x) : (x) => left(x) + right(x)
    }
    return result
  }
  const formula = sum()
  if (index !== tokens.length) throw new Error(invalid)
  return formula
}

export function samplePlot(expression: string, from: number, to: number) {
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    from < -1e6 ||
    to > 1e6 ||
    to - from < 0.0001
  )
    throw new Error('Choose an increasing x range between −1,000,000 and 1,000,000.')
  const fn = compilePlot(expression)
  const samples = 640
  const values = Array.from({ length: samples + 1 }, (_, i) => {
    const value = fn(from + ((to - from) * i) / samples)
    return Math.abs(value) < 1e100 ? value : NaN
  })
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (finite.length < 2) throw new Error('No curve in this range. Try different x limits.')
  // Only crop an extreme value when the curve actually diverges near it.
  // Trimming the top few percent unconditionally cuts off Gaussian peaks.
  const tail = Math.floor(finite.length * 0.04)
  const a = finite[tail],
    b = finite[finite.length - 1 - tail]
  const margin = (b - a) * 0.65
  let low = finite[0]
  let high = finite[finite.length - 1]
  function diverges(extreme: number) {
    const index = values.indexOf(extreme)
    if (index === 0 || index === samples) return false
    if (!Number.isFinite(values[index - 1]) || !Number.isFinite(values[index + 1])) return true
    // Sample ever closer to the largest deviation from the middle of the
    // range. The shoulders of a finite peak converge. A pole keeps growing.
    let step = (to - from) / samples
    let x = from + index * step
    const distance = (v: number) => Math.abs(v - (a + b) / 2)
    let best = distance(extreme),
      shoulder = 0
    for (let i = 1; i <= 16; i++) {
      step /= 2
      const left = distance(fn(x - step)),
        right = distance(fn(x + step))
      if (!Number.isFinite(left) || !Number.isFinite(right)) return true
      if (i === 6) shoulder = Math.max(left, right)
      if (i === 16) return Math.max(left, right) > 4 * shoulder && shoulder > 0
      if (Math.max(left, right) > best) {
        x += left > right ? -step : step
        best = Math.max(left, right)
      }
    }
    return false
  }
  if ((low < a - margin && diverges(low)) || (high > b + margin && diverges(high))) {
    low = Math.max(low, a - margin)
    high = Math.min(high, b + margin)
  }
  const pad = (high - low) * 0.12 || Math.max(1, Math.abs(high) * 0.15)
  low -= pad
  high += pad
  return { values, low, high }
}
