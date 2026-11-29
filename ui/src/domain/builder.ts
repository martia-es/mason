import type { Method } from './types'

/**
 * The visual editors (request-style and model-style) edit one shared Draft and both compile it to an
 * OpenAPI 3.1 document. That document goes through the normal import pipeline, so validation,
 * policy scoring and the all-or-nothing save are exactly the same as importing a file.
 */
export type Prim = 'string' | 'integer' | 'number' | 'boolean'
export const PRIMS: Prim[] = ['string', 'integer', 'number', 'boolean']

export interface Field { name: string; type: Prim | 'ref'; ref?: string; list: boolean; required: boolean }
export interface Model { name: string; fields: Field[] }
export interface Param { in: 'query' | 'header' | 'path'; name: string; type: Prim; required: boolean }
export interface Reply { status: string; desc: string; model?: string; list?: boolean }
export interface Endpoint { method: Method; path: string; summary: string; tag: string; params: Param[]; body?: string; responses: Reply[] }
export interface Draft { title: string; version: string; desc: string; models: Model[]; endpoints: Endpoint[] }

export const emptyDraft = (): Draft => ({ title: '', version: '1.0.0', desc: '', models: [], endpoints: [] })
export const newEndpoint = (): Endpoint => ({ method: 'GET', path: '/', summary: '', tag: '', params: [], responses: [{ status: '200', desc: 'OK' }] })
export const newField = (): Field => ({ name: '', type: 'string', list: false, required: false })

export const pathParams = (path: string) => [...path.matchAll(/\{([^}/]+)\}/g)].map((m) => m[1])
const cap = (s: string) => s.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c) => (c ?? '').toUpperCase()).replace(/^./, (c) => c.toUpperCase())
const safe = (n: string) => cap(n) || 'Model'

/** Builds a model (and the nested ones it needs) from an example JSON value. */
export function inferModels(value: unknown, name: string): { root?: { model: string; list: boolean }; models: Model[] } {
  const models: Model[] = []
  const build = (obj: Record<string, unknown>, mname: string): string => {
    const fields: Field[] = []
    for (const [k, v] of Object.entries(obj)) {
      const list = Array.isArray(v)
      const item = list ? v[0] : v
      if (item && typeof item === 'object' && !Array.isArray(item)) fields.push({ name: k, type: 'ref', ref: build(item as Record<string, unknown>, mname + safe(k)), list, required: true })
      else fields.push({ name: k, type: typeof item === 'number' ? (Number.isInteger(item) ? 'integer' : 'number') : typeof item === 'boolean' ? 'boolean' : 'string', list, required: true })
    }
    models.push({ name: mname, fields })
    return mname
  }
  const list = Array.isArray(value)
  const first = list ? value[0] : value
  if (!first || typeof first !== 'object' || Array.isArray(first)) return { models }
  return { root: { model: build(first as Record<string, unknown>, safe(name)), list }, models }
}

const schemaOf = (f: Field) => {
  const base = f.type === 'ref' ? { $ref: `#/components/schemas/${f.ref}` } : { type: f.type }
  return f.list ? { type: 'array', items: base } : base
}

export function toSpec(d: Draft): Record<string, any> {
  const paths: Record<string, any> = {}
  const tags = new Set<string>()
  for (const e of d.endpoints) {
    if (e.tag) tags.add(e.tag)
    const declared = e.params.filter((p) => p.name)
    const params: any[] = [
      ...pathParams(e.path).map((n) => ({ name: n, in: 'path', required: true, schema: { type: declared.find((p) => p.in === 'path' && p.name === n)?.type ?? 'string' } })),
      ...declared.filter((p) => p.in !== 'path').map((p) => ({ name: p.name, in: p.in, required: p.required, schema: { type: p.type } })),
    ]
    const ref = (m: string, list?: boolean) => ({ 'application/json': { schema: list ? { type: 'array', items: { $ref: `#/components/schemas/${m}` } } : { $ref: `#/components/schemas/${m}` } } })
    const responses: Record<string, any> = {}
    for (const r of e.responses.filter((x) => x.status)) responses[r.status] = { description: r.desc || r.status, ...(r.model ? { content: ref(r.model, r.list) } : {}) }
    const op: Record<string, any> = {
      summary: e.summary || undefined,
      operationId: e.method.toLowerCase() + e.path.split('/').filter(Boolean).map((s) => cap(s.replace(/[{}]/g, ''))).join(''),
      tags: e.tag ? [e.tag] : undefined,
      parameters: params.length ? params : undefined,
      requestBody: e.body ? { required: true, content: ref(e.body) } : undefined,
      responses: Object.keys(responses).length ? responses : { '200': { description: 'OK' } },
    }
    ;(paths[e.path] ??= {})[e.method.toLowerCase()] = op
  }
  const schemas: Record<string, any> = {}
  for (const m of d.models) {
    const fs = m.fields.filter((f) => f.name)
    schemas[m.name] = { type: 'object', properties: Object.fromEntries(fs.map((f) => [f.name, schemaOf(f)])), ...(fs.some((f) => f.required) ? { required: fs.filter((f) => f.required).map((f) => f.name) } : {}) }
  }
  return {
    openapi: '3.1.0',
    info: { title: d.title, version: d.version, ...(d.desc ? { description: d.desc } : {}) },
    ...(tags.size ? { tags: [...tags].map((name) => ({ name })) } : {}),
    paths,
    ...(Object.keys(schemas).length ? { components: { schemas } } : {}),
  }
}

/** JSON is valid YAML, and the service and the import page both accept it. */
export const toContract = (d: Draft) => JSON.stringify(toSpec(d), null, 2)

export function problems(d: Draft): string[] {
  const out: string[] = []
  if (!d.title.trim()) out.push('Give the API a name.')
  if (!/^\d+\.\d+\.\d+/.test(d.version)) out.push('Version should look like 1.0.0.')
  if (!d.endpoints.length) out.push('Add at least one endpoint.')
  const seen = new Set<string>()
  d.endpoints.forEach((e, i) => {
    if (!e.path.startsWith('/')) out.push(`Endpoint ${i + 1}: the path must start with “/”.`)
    const k = e.method + ' ' + e.path
    if (seen.has(k)) out.push(`${k} is defined twice.`)
    seen.add(k)
    for (const r of [e.body, ...e.responses.map((x) => x.model)]) if (r && !d.models.some((m) => m.name === r)) out.push(`${k} uses a model that no longer exists (${r}).`)
  })
  return out
}

/** A sample JSON value for a model, like the "Example Value" in Swagger UI. */
export function exampleFor(d: Draft, name: string, seen: string[] = []): unknown {
  const m = d.models.find((x) => x.name === name)
  if (!m || seen.includes(name)) return {}
  const one = (f: Field): unknown => (f.type === 'ref' ? exampleFor(d, f.ref ?? '', [...seen, name]) : f.type === 'string' ? 'string' : f.type === 'boolean' ? true : 0)
  return Object.fromEntries(m.fields.filter((f) => f.name).map((f) => [f.name, f.list ? [one(f)] : one(f)]))
}
