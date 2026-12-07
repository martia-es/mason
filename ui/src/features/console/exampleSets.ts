import type { ExampleSet, ExampleSetInput } from '../../data/repository'
import { paramsOf } from '../../domain/samples'
import { bodyInput, extraHeaders, paramValue, type Draft, type Hit, type Row } from './model'
import { fieldsFrom } from './fields'

/** The draft with an example set's values filled in. Fields the set doesn't mention keep what the user typed. */
export function applyExampleSet(h: Hit, draft: Draft, set: ExampleSet): Draft {
  const ps = paramsOf(h.a, h.o)
  const vals = { ...draft.vals }
  for (const [k, x] of Object.entries(set.path_params)) vals[`path:${k}`] = x
  for (const [k, x] of Object.entries(set.query)) vals[`query:${k}`] = x
  const contractHeaders = new Map(ps.filter((p) => p.loc === 'header').map((p) => [p.name.toLowerCase(), p.name]))
  const extra: Row[] = (draft.headers ?? []).filter((r) => !Object.keys(set.headers).some((k) => k.toLowerCase() === r.name.trim().toLowerCase()))
  for (const [k, x] of Object.entries(set.headers)) {
    const own = contractHeaders.get(k.toLowerCase())
    if (own) vals[`header:${own}`] = x
    else extra.push({ name: k, value: x })
  }
  let next: Draft = { ...draft, vals, headers: extra }
  const b = set.body
  if (b === null || b === undefined) return next
  const plain = typeof b === 'object' && !Array.isArray(b)
  const asText = (x: unknown) => (x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x))
  if (draft.kind === 'fields' && plain) next = { ...next, fields: fieldsFrom(h.o, b) }
  else if (draft.kind === 'form' && plain) next = { ...next, form: Object.entries(b as object).map(([name, x]) => ({ name, value: asText(x) })) }
  else if (draft.kind === 'multipart' && plain) next = { ...next, parts: Object.entries(b as object).map(([name, x]) => ({ name, value: asText(x) })) }
  else if (typeof b === 'string') next = { ...next, kind: 'raw', raw: b }
  else next = { ...next, kind: 'json', vals: { ...next.vals, body: JSON.stringify(b, null, 2) } }
  return next
}

/** What the draft would store as an example set; a string explains why it can't be saved. */
export function exampleFromDraft(h: Hit, draft: Draft, environment: string): Omit<ExampleSetInput, 'name' | 'description'> | string {
  const ps = paramsOf(h.a, h.o)
  const pick = (loc: 'path' | 'query' | 'header') =>
    Object.fromEntries(ps.filter((p) => p.loc === loc).map((p) => [p.name, paramValue(draft.vals, p)] as const).filter(([, x]) => x !== ''))
  const sent = bodyInput(h.a, h.o, draft)
  if (typeof sent === 'string') return sent
  if (sent.multipart?.some((p) => 'content_base64' in p)) return 'Files can’t be saved as example data: remove them or use text parts.'
  const body = sent.form ?? (sent.multipart ? Object.fromEntries(sent.multipart.map((p) => [p.name, 'value' in p ? p.value : ''])) : sent.body)
  return {
    environment, method: h.o.method, path: h.o.path,
    path_params: pick('path'), query: pick('query') as Record<string, string>, headers: { ...extraHeaders(draft), ...pick('header') },
    body: body ?? null,
  }
}
