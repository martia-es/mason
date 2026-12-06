import { bodyOf, kindOf } from '../../domain/samples'
import type { TryInput } from '../../data/repository'
import type { Api, Operation } from '../../domain/types'

/** What a body field holds. The user picks it; Mason turns it into whatever the API takes. */
export type FieldType = 'text' | 'number' | 'boolean' | 'json' | 'file'
export interface FieldFile { filename: string; type: string; b64: string; size: number }
export interface Field { name: string; type: FieldType; value: string; file?: FieldFile }
/** The wire formats a field list can become. */
export type Encoding = 'json' | 'form' | 'multipart'

export const FIELD_TYPES: [FieldType, string][] = [['text', 'Text'], ['number', 'Number'], ['boolean', 'True / false'], ['json', 'Object / list'], ['file', 'File']]
export const ENCODING: Record<Encoding, { label: string; mediaType: string }> = {
  json: { label: 'JSON', mediaType: 'application/json' },
  form: { label: 'form fields', mediaType: 'application/x-www-form-urlencoded' },
  multipart: { label: 'multipart form', mediaType: 'multipart/form-data' },
}

/** Biggest upload the proxy accepts by default (`MASON_PROXY_MAX_REQUEST_BYTES`). */
const MAX_UPLOAD = 256 * 1024

/** The structured formats the contract declares, in its order. No contract body means JSON. */
export function accepts(o: Operation): Encoding[] {
  const types = o.doc?.body ? (o.doc.body.mediaTypes.length ? o.doc.body.mediaTypes : [o.doc.body.mediaType]) : []
  const kinds = [...new Set(types.map(kindOf))].filter((k): k is Encoding => k !== 'raw')
  return types.length ? kinds : ['json']
}

/** Whether a fields form fits this operation: a structured format and an object (not a list or text) as the body. */
export function fitsFields(a: Api, o: Operation): boolean {
  if (!accepts(o).length) return false
  const ex = bodyOf(a, o)?.json
  return ex == null || (typeof ex === 'object' && !Array.isArray(ex))
}

const typeOf = (schemaType: string | undefined, x: unknown): FieldType => {
  const t = (schemaType ?? '').toLowerCase()
  if (/binary|base64/.test(t)) return 'file'
  if (/^(integer|number)/.test(t)) return 'number'
  if (t.startsWith('boolean')) return 'boolean'
  if (/^(object|array)/.test(t)) return 'json'
  if (t) return 'text'
  return typeof x === 'number' ? 'number' : typeof x === 'boolean' ? 'boolean' : x !== null && typeof x === 'object' ? 'json' : 'text'
}
const asText = (x: unknown) => (x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x))
const noFile = (): FieldFile => ({ filename: '', type: '', b64: '', size: 0 })

/** Fields from an object body (an example, saved example data or edited JSON), typed by the contract when it says. */
export function fieldsFrom(o: Operation, value: unknown): Field[] {
  const top = (o.doc?.body?.fields ?? []).filter((f) => !/[.\[\]]/.test(f.path))
  const schema = new Map(top.map((f) => [f.path, f.type]))
  const obj = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const names = [...new Set([...Object.keys(obj), ...top.filter((f) => f.required || /binary|base64/.test(f.type)).map((f) => f.path)])]
  return names.map((name) => {
    const type = typeOf(schema.get(name), obj[name])
    return type === 'file' ? { name, type, value: '', file: noFile() } : { name, type, value: asText(obj[name]) }
  })
}

export const fieldRows = (a: Api, o: Operation, fields: Field[] | undefined) => fields ?? fieldsFrom(o, bodyOf(a, o)?.json)
export const requiredFields = (o: Operation) => (o.doc?.body?.fields ?? []).filter((f) => f.required && !/[.\[\]]/.test(f.path)).map((f) => f.path)

/** Which format the fields go out as. Files need multipart; otherwise JSON when the API takes it, since it keeps types and nesting. */
export function encodingFor(o: Operation, fields: Field[]): { enc: Encoding; note?: string } | { error: string } {
  const ok = accepts(o)
  const used = fields.filter((f) => f.name)
  if (used.some((f) => f.type === 'file')) {
    return ok.includes('multipart') ? { enc: 'multipart' } : { error: `This operation doesn’t take files: it expects ${ok.map((k) => ENCODING[k].label).join(' or ')}. Remove the file field or change its type.` }
  }
  const nested = used.some((f) => f.type === 'json')
  if (ok.includes('json')) return { enc: 'json' }
  const enc: Encoding = ok.includes('form') ? 'form' : 'multipart'
  return nested ? { enc, note: 'This API takes form fields, so objects and lists are sent as text.' } : { enc }
}

const isPlaceholder = (s: string) => /\{\{\s*\w+\s*\}\}/.test(s)

/** One field's value as JSON; a string result is the problem to show. */
function jsonValue(f: Field): { ok: unknown } | { error: string } {
  if (f.type === 'number') {
    if (f.value.trim() === '' || isPlaceholder(f.value)) return { ok: f.value }
    const n = Number(f.value)
    return Number.isFinite(n) ? { ok: n } : { error: `${f.name} should be a number.` }
  }
  if (f.type === 'boolean') return { ok: f.value === 'true' }
  if (f.type === 'json') {
    if (f.value.trim() === '') return { ok: null }
    try { return { ok: JSON.parse(f.value) } } catch { return { error: `${f.name} isn’t a valid object or list.` } }
  }
  return { ok: f.value }
}

/** The fields as a JSON object (what "Edit as JSON" starts from). */
export function fieldsToJson(fields: Field[]): Record<string, unknown> | string {
  const out: Record<string, unknown> = {}
  for (const f of fields) {
    if (!f.name || f.type === 'file') continue
    const v = jsonValue(f)
    if ('error' in v) return v.error
    out[f.name] = v.ok
  }
  return out
}

export type Sent = { body?: unknown; form?: Record<string, string | string[]>; multipart?: NonNullable<TryInput['multipart']> }

/** What to send for a fields form; a string explains why it can't be sent. */
export function encodeFields(o: Operation, fields: Field[]): { enc: Encoding; sent: Sent } | string {
  const plan = encodingFor(o, fields)
  if ('error' in plan) return plan.error
  const missing = requiredFields(o).filter((name) => !fields.some((f) => f.name === name && (f.type === 'file' ? !!f.file?.b64 : f.value !== '')))
  if (missing.length) return `Required field${missing.length > 1 ? 's' : ''} missing: ${missing.join(', ')}.`
  const used = fields.filter((f) => f.name)
  if (plan.enc === 'json') {
    const body = fieldsToJson(used)
    return typeof body === 'string' ? body : { enc: 'json', sent: { body } }
  }
  const bad = used.map((f) => (f.type === 'number' || f.type === 'json' ? jsonValue(f) : { ok: 0 })).find((v) => 'error' in v)
  if (bad && 'error' in bad) return bad.error
  if (plan.enc === 'form') {
    const form: Record<string, string | string[]> = {}
    for (const f of used) {
      const had = form[f.name]
      form[f.name] = had === undefined ? f.value : [...(Array.isArray(had) ? had : [had]), f.value]
    }
    return { enc: 'form', sent: { form } }
  }
  const multipart: NonNullable<TryInput['multipart']> = []
  let size = 0
  for (const f of used) {
    if (f.type !== 'file') multipart.push({ name: f.name, value: f.type === 'boolean' ? String(f.value === 'true') : f.value })
    else if (f.file?.b64) { size += f.file.size; multipart.push({ name: f.name, content_base64: f.file.b64, filename: f.file.filename, ...(f.file.type && { content_type: f.file.type }) }) }
  }
  if (size > MAX_UPLOAD) return `The files are ${Math.ceil(size / 1024)} KB: Mason accepts ${MAX_UPLOAD / 1024} KB per request by default.`
  return { enc: 'multipart', sent: { multipart } }
}

/** The encoded body as it goes on the wire, for the preview. */
export function preview(enc: Encoding, sent: Sent): string {
  if (enc === 'json') return JSON.stringify(sent.body, null, 2)
  if (enc === 'form') return new URLSearchParams(Object.entries(sent.form ?? {}).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v]]))).toString()
  const b = '----MasonBoundary'
  return [...(sent.multipart ?? []).map((p) => ('value' in p
    ? `--${b}\nContent-Disposition: form-data; name="${p.name}"\n\n${p.value}`
    : `--${b}\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\nContent-Type: ${p.content_type ?? 'application/octet-stream'}\n\n<${p.filename}>`)), `--${b}--`].join('\n')
}
