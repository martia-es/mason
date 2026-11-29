import type { Api } from './types'

const HUES = ['c-peach', 'c-lilac', 'c-mint', 'c-sky', 'c-rose', 'c-sand']

export const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
export const tone = (s: string) => HUES[hash(s) % HUES.length]

export const initials = (n: string) =>
  n
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

/** Deterministic fake fingerprint, stable per slug + version. */
export function sha(slug: string, v: string) {
  let h = hash(slug + v)
  let out = ''
  for (let i = 0; i < 64; i++) {
    h = (h * 1103515245 + 12345) >>> 0
    out += ((h >>> 16) & 15).toString(16)
  }
  return out
}

export function ageDays(a: Api) {
  const t = a.versions[0].age
  if (t === 'now') return 0
  const m = t.match(/(\d+) (day|week|month)/)
  return m ? +m[1] * ({ day: 1, week: 7, month: 30 }[m[2] as 'day' | 'week' | 'month']) : 999
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function updatedOn(a: Api) {
  const d = new Date()
  d.setDate(d.getDate() - ageDays(a))
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export const METHOD_COLORS: Record<string, string> = {
  GET: '#7a7a7a',
  POST: '#f9905a',
  PUT: '#bdbdbd',
  PATCH: '#bdbdbd',
  DELETE: '#e2e2e2',
}
