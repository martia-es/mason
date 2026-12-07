/** One line of a unified diff. `a`/`b` are 1-based line numbers in the old/new text. */
export type DiffLine =
  | { kind: 'ctx'; text: string; a: number; b: number }
  | { kind: 'del'; text: string; a: number }
  | { kind: 'add'; text: string; b: number }

export interface Hunk { aStart: number; aLen: number; bStart: number; bLen: number; lines: DiffLine[] }

/** Line diff with Myers' O((N+M)·D) algorithm: fast when the two texts are mostly alike, as versions are. */
export function diffLines(oldText: string, newText: string): DiffLine[] {
  const a = oldText === '' ? [] : oldText.split('\n')
  const b = newText === '' ? [] : newText.split('\n')
  const n = a.length, m = b.length, max = n + m, off = max
  const v = new Int32Array(2 * max + 2)
  const trace: Int32Array[] = []
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) { x++; y++ }
      v[off + k] = x
      if (x >= n && y >= m) break outer
    }
  }
  // Walk the trace back from the end to recover the edit script.
  const out: DiffLine[] = []
  let x = n, y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const vd = trace[d], k = x - y
    const prevK = k === -d || (k !== d && vd[off + k - 1] < vd[off + k + 1]) ? k + 1 : k - 1
    const px = vd[off + prevK], py = px - prevK
    while (x > px && y > py) { x--; y--; out.push({ kind: 'ctx', text: a[x], a: x + 1, b: y + 1 }) }
    if (d > 0) {
      if (x === px) { y--; out.push({ kind: 'add', text: b[y], b: y + 1 }) }
      else { x--; out.push({ kind: 'del', text: a[x], a: x + 1 }) }
    }
  }
  return out.reverse()
}

/** Groups a diff into hunks with `context` unchanged lines around each change, like `git diff -U3`. */
export function toHunks(lines: DiffLine[], context = 3): Hunk[] {
  const hunks: Hunk[] = []
  const changed = lines.map((l, i) => (l.kind === 'ctx' ? -1 : i)).filter((i) => i >= 0)
  if (!changed.length) return hunks
  let start = Math.max(0, changed[0] - context), end = Math.min(lines.length, changed[0] + context + 1)
  const flush = () => {
    const ls = lines.slice(start, end)
    const firstA = ls.find((l) => l.kind !== 'add') as { a: number } | undefined
    const firstB = ls.find((l) => l.kind !== 'del') as { b: number } | undefined
    const aLen = ls.filter((l) => l.kind !== 'add').length, bLen = ls.filter((l) => l.kind !== 'del').length
    hunks.push({ aStart: firstA?.a ?? 0, aLen, bStart: firstB?.b ?? 0, bLen, lines: ls })
  }
  for (const i of changed.slice(1)) {
    if (i - context <= end) end = Math.min(lines.length, i + context + 1)
    else { flush(); start = i - context; end = Math.min(lines.length, i + context + 1) }
  }
  flush()
  return hunks
}

/** Pretty JSON with keys sorted at every level, so two versions differ only where their content does. */
export function canonicalJson(value: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(sort)
      : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])]))
        : x
  return JSON.stringify(sort(value), null, 2)
}
