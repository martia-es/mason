import { latestPub, shown } from '../../domain/rules'
import { bodyOf, hasBody, kindOf, paramDefault, paramsOf, type BodyKind, type BodySpec, type Param } from '../../domain/samples'
import type { TryInput } from '../../data/repository'
import type { Api, Operation, Version } from '../../domain/types'
import { encodeFields, fieldRows, type Field } from './fields'

export interface Hit { a: Api; o: Operation; i: number; v: Version }
export const hitKey = (h: Pick<Hit, 'a' | 'i'>) => `${h.a.slug}:${h.i}`

/** Operations to list: one API (any version) or the latest published version of every API. */
export function endpointHits(apis: Api[], slug: string | undefined, version: string | null, q: string, method: string): Hit[] {
  const needle = q.trim().toLowerCase()
  const hits: Hit[] = []
  for (const a of apis) {
    if (slug && a.slug !== slug) continue
    const v = slug ? (a.versions.find((x) => x.v === version) ?? latestPub(a) ?? shown(a)) : latestPub(a)
    if (!v) continue
    a.ops.forEach((o, i) => {
      if ((!method || o.method === method) && (!needle || `${o.path} ${o.summary} ${a.name}`.toLowerCase().includes(needle))) hits.push({ a, o, i, v })
    })
  }
  return hits.sort((x, y) => x.a.slug.localeCompare(y.a.slug) || x.o.path.localeCompare(y.o.path) || x.o.method.localeCompare(y.o.method))
}

export type { BodyKind }
/** `fields` is the default: one key/type/value form that Mason encodes as the contract asks. The others are the advanced editors. */
export type DraftKind = BodyKind | 'fields'
/** A form field or multipart text part. */
export interface Row { name: string; value: string }
/** A file chosen for a multipart part, already read as base64. */
export interface FilePart { name: string; filename: string; type: string; b64: string; size: number }
export interface Draft {
  vals: Record<string, string>
  kind: DraftKind
  tab: string
  /** Body fields. `undefined` until edited: then they come from the contract's example. */
  fields?: Field[]
  /** Why switching between the fields form and the code editor was refused. */
  codeError?: string
  /** Form fields. `undefined` until edited: then they come from the contract's example. */
  form?: Row[]
  parts?: (Row | FilePart)[]
  raw?: string
  rawType?: string
  /** Extra request headers the user typed; blank names are ignored. */
  headers?: Row[]
}

export const extraHeaders = (d: Draft): Record<string, string> =>
  Object.fromEntries((d.headers ?? []).map((h) => [h.name.trim(), h.value] as const).filter(([k]) => k !== ''))

export const isFile = (p: Row | FilePart): p is FilePart => 'b64' in p

export const paramValue = (vals: Draft['vals'], p: Pick<Param, 'name' | 'loc' | 'example'>) => vals[`${p.loc}:${p.name}`] ?? paramDefault(p)

/** The draft a fresh endpoint starts with: the body type its contract asks for. */
export function freshDraft(o: Operation): Draft {
  const kind = kindOf(o.doc?.body?.mediaType)
  const ex = o.doc?.body?.example
  const objectBody = ex == null || (typeof ex === 'object' && !Array.isArray(ex))
  return { vals: {}, kind: kind !== 'raw' && objectBody ? 'fields' : kind, tab: '' }
}

/** Rows to start a form or multipart body from: the top-level fields of the contract's example. */
export function rowsFromExample(o: Operation, example: unknown): (Row | FilePart)[] {
  const binary = new Set((o.doc?.body?.fields ?? []).filter((f) => /binary|base64/.test(f.type) && !f.path.includes('.')).map((f) => f.path))
  const obj = example && typeof example === 'object' && !Array.isArray(example) ? (example as Record<string, unknown>) : {}
  const required = (o.doc?.body?.fields ?? []).filter((f) => f.required && !/[.\[\]]/.test(f.path)).map((f) => f.path)
  const names = [...new Set([...Object.keys(obj), ...binary, ...required])]
  return names.map((n) => (binary.has(n) ? { name: n, filename: '', type: '', b64: '', size: 0 } : { name: n, value: obj[n] == null || typeof obj[n] === 'object' ? (obj[n] == null ? '' : JSON.stringify(obj[n])) : String(obj[n]) }))
}

export function buildUrl(base: string, a: Api, o: Operation, vals: Draft['vals']) {
  const ps = paramsOf(a, o)
  const path = o.path.replace(/\{(\w+)\}/g, (m, n: string) => paramValue(vals, ps.find((p) => p.loc === 'path' && p.name === n) ?? { name: n, loc: 'path' }) || m)
  const qs = ps
    .filter((p) => p.loc === 'query')
    .map((p) => [p.name, paramValue(vals, p)] as const)
    .filter(([, x]) => x !== '')
    .map(([k, x]) => `${k}=${encodeURIComponent(x)}`)
    .join('&')
  return base + path + (qs ? '?' + qs : '')
}

export const cookieParams = (a: Api, o: Operation, vals: Draft['vals']): Record<string, string> =>
  Object.fromEntries(paramsOf(a, o).filter((p) => p.loc === 'cookie').map((p) => [p.name, paramValue(vals, p)] as const).filter(([, value]) => value !== ''))

export const cookieHeader = (cookies: Record<string, string>) =>
  Object.entries(cookies).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('; ')

/** Biggest multipart upload the proxy accepts by default (`MASON_PROXY_MAX_REQUEST_BYTES`). */
export const MAX_UPLOAD = 256 * 1024

export const jsonText = (a: Api, o: Operation, d: Draft) => d.vals.body ?? JSON.stringify(bodyOf(a, o)?.json ?? {}, null, 2)
export const formRows = (a: Api, o: Operation, d: Draft): Row[] => d.form ?? rowsFromExample(o, bodyOf(a, o)?.json).filter((r): r is Row => !isFile(r))
export const partRows = (a: Api, o: Operation, d: Draft): (Row | FilePart)[] => d.parts ?? rowsFromExample(o, bodyOf(a, o)?.json)
export const rawType = (o: Operation, d: Draft) => d.rawType ?? (o.doc?.body && kindOf(o.doc.body.mediaType) === 'raw' ? o.doc.body.mediaType : 'text/plain')

/** What to send as the body, in the fields the service takes. A string means the draft can't be sent. */
export function bodyInput(a: Api, o: Operation, d: Draft): { body?: unknown; form?: Record<string, string | string[]>; multipart?: NonNullable<TryInput['multipart']>; headers?: Record<string, string> } | string {
  if (!hasBody(o)) return {}
  if (d.kind === 'fields') {
    const out = encodeFields(o, fieldRows(a, o, d.fields))
    return typeof out === 'string' ? out : out.sent
  }
  const required = (o.doc?.body?.fields ?? []).filter((f) => f.required && !/[.\[\]]/.test(f.path)).map((f) => f.path)
  if (d.kind === 'json') {
    try {
      const body = JSON.parse(jsonText(a, o, d))
      const missing = required.filter((name) => !body || typeof body !== 'object' || !(name in body) || body[name] == null || body[name] === '')
      if (missing.length) return `Required field${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}.`
      return { body }
    } catch { return 'The JSON body isn’t valid.' }
  }
  if (d.kind === 'form') {
    const rows = formRows(a, o, d)
    const missing = required.filter((name) => !rows.some((r) => r.name === name && r.value !== ''))
    if (missing.length) return `Required field${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}.`
    const form: Record<string, string | string[]> = {}
    for (const r of rows) {
      if (!r.name) continue
      const had = form[r.name]
      form[r.name] = had === undefined ? r.value : [...(Array.isArray(had) ? had : [had]), r.value]
    }
    return { form }
  }
  if (d.kind === 'multipart') {
    const rows = partRows(a, o, d)
    const missing = required.filter((name) => !rows.some((r) => r.name === name && (isFile(r) ? !!r.b64 : r.value !== '')))
    if (missing.length) return `Required field${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}.`
    const multipart: NonNullable<TryInput['multipart']> = []
    let size = 0
    for (const p of rows) {
      if (!p.name) continue
      if (!isFile(p)) multipart.push({ name: p.name, value: p.value })
      else if (p.b64) { size += p.size; multipart.push({ name: p.name, content_base64: p.b64, filename: p.filename, ...(p.type && { content_type: p.type }) }) }
    }
    if (size > MAX_UPLOAD) return `The files are ${Math.ceil(size / 1024)} KB: Mason accepts ${MAX_UPLOAD / 1024} KB per request by default.`
    return { multipart }
  }
  return { body: d.raw ?? '', headers: { 'Content-Type': rawType(o, d) } }
}

/** The body as code samples show it (the current draft, or the contract's example when it isn't valid). */
export function bodySpec(a: Api, o: Operation, d: Draft): BodySpec | null {
  if (!hasBody(o)) return null
  if (d.kind === 'fields') {
    const fields = fieldRows(a, o, d.fields)
    const out = encodeFields(o, fields)
    if (typeof out === 'string') return { kind: 'json', json: bodyOf(a, o)?.json ?? {} }
    if (out.enc === 'form') return { kind: 'form', rows: Object.entries(out.sent.form ?? {}).flatMap(([name, v]) => (Array.isArray(v) ? v : [v]).map((value) => ({ name, value }))) }
    if (out.enc === 'multipart') return { kind: 'multipart', parts: (out.sent.multipart ?? []).map((p) => ('value' in p ? { name: p.name, value: p.value } : { name: p.name, filename: p.filename })) }
    return { kind: 'json', json: out.sent.body }
  }
  if (d.kind === 'form') return { kind: 'form', rows: formRows(a, o, d).filter((r) => r.name) }
  if (d.kind === 'multipart') return { kind: 'multipart', parts: partRows(a, o, d).filter((p) => p.name).map((p) => (isFile(p) ? { name: p.name, filename: p.filename } : { name: p.name, value: p.value })) }
  if (d.kind === 'raw') return { kind: 'raw', text: d.raw ?? '', type: rawType(o, d) }
  try { return { kind: 'json', json: JSON.parse(jsonText(a, o, d)) } } catch { return { kind: 'json', json: bodyOf(a, o)?.json ?? {} } }
}
