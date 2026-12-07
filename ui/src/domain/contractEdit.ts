import { parse } from 'yaml'
/**
 * Edits an OpenAPI document in place, one targeted change at a time, so everything the editor does not
 * understand (extensions, examples, callbacks…) survives. Every function mutates the document it is given:
 * call them through `edit`, which works on a copy.
 */

// An OpenAPI document has no fixed shape worth typing here.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Doc = Record<string, any>
type Node = Record<string, any>

export const edit = (doc: Doc, fn: (d: Doc) => void): Doc => {
  const copy = structuredClone(doc)
  fn(copy)
  return copy
}

/** Parses a contract written as JSON or YAML; undefined when it is not an object. */
export function parseDoc(text: string): Doc | undefined {
  try {
    const v = parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
  } catch {
    return undefined
  }
}
export const stringify = (doc: Doc) => JSON.stringify(doc, null, 2)

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace']
export const isObj = (x: unknown): x is Node => !!x && typeof x === 'object' && !Array.isArray(x)

// ---------------------------------------------------------------- references

/** Follows local `$ref`s (`#/components/...`). `ref` is the last component name, when one was followed. */
export function deref(doc: Doc, node: unknown): { node: Node | undefined; ref?: string } {
  let cur = node
  let ref: string | undefined
  for (let hops = 0; hops < 10 && isObj(cur) && typeof cur.$ref === 'string'; hops++) {
    const parts = cur.$ref.match(/^#\/(.+)$/)?.[1].split('/').map((p: string) => p.replace(/~1/g, '/').replace(/~0/g, '~'))
    if (!parts) return { node: undefined, ref }
    let t: unknown = doc
    for (const p of parts) t = isObj(t) ? t[p] : undefined
    ref = parts[parts.length - 1]
    cur = t
  }
  return { node: isObj(cur) ? cur : undefined, ref }
}

// ---------------------------------------------------------------- operations

export interface OpRef { key: string; method: string; path: string; summary: string; deprecated: boolean }
export const opKey = (method: string, path: string) => `${method.toUpperCase()} ${path}`

export function listOps(doc: Doc): OpRef[] {
  const out: OpRef[] = []
  for (const [path, item] of Object.entries(isObj(doc.paths) ? doc.paths : {}))
    for (const m of METHODS) {
      const op = isObj(item) ? item[m] : undefined
      if (isObj(op)) out.push({ key: opKey(m, path), method: m.toUpperCase(), path, summary: typeof op.summary === 'string' ? op.summary : '', deprecated: !!op.deprecated })
    }
  return out
}

export function opAt(doc: Doc, key: string): Node | undefined {
  const [method, ...rest] = key.split(' ')
  const op = (isObj(doc.paths) ? doc.paths[rest.join(' ')] : undefined)?.[method.toLowerCase()]
  return isObj(op) ? op : undefined
}

export function addOperation(doc: Doc, method: string, path: string): string {
  const p = path.startsWith('/') ? path : `/${path}`
  doc.paths = isObj(doc.paths) ? doc.paths : {}
  doc.paths[p] = isObj(doc.paths[p]) ? doc.paths[p] : {}
  doc.paths[p][method.toLowerCase()] = { summary: '', responses: { '200': { description: 'OK' } } }
  return opKey(method, p)
}

export function removeOperation(doc: Doc, key: string) {
  const [method, ...rest] = key.split(' ')
  const path = rest.join(' ')
  const item = isObj(doc.paths) ? doc.paths[path] : undefined
  if (!isObj(item)) return
  delete item[method.toLowerCase()]
  if (!METHODS.some((m) => m in item)) delete doc.paths[path] // keep `parameters`-only path items out
}

export function setOpText(op: Node, field: 'summary' | 'description' | 'operationId', value: string) {
  if (value === '') delete op[field]
  else op[field] = value
}
export function setDeprecated(op: Node, on: boolean) {
  if (on) op.deprecated = true
  else delete op.deprecated
}

// ---------------------------------------------------------------- parameters

export const SCALARS = ['string', 'integer', 'number', 'boolean'] as const
export interface ParamRow { index: number; name: string; in: string; required: boolean; type: string; description: string; readonly: boolean }

export function paramRows(doc: Doc, op: Node): ParamRow[] {
  return (Array.isArray(op.parameters) ? op.parameters : []).map((raw: unknown, index: number) => {
    const { node, ref } = deref(doc, raw)
    const schema = deref(doc, node?.schema).node
    return {
      index, name: String(node?.name ?? ref ?? '?'), in: String(node?.in ?? 'query'), required: !!node?.required || node?.in === 'path',
      type: String(schema?.type ?? 'string'), description: String(node?.description ?? ''), readonly: ref !== undefined,
    }
  })
}

export function addParam(op: Node) {
  const list: Node[] = (op.parameters = Array.isArray(op.parameters) ? op.parameters : [])
  let n = 1
  while (list.some((p) => p?.name === `param${n}`)) n++
  list.push({ name: `param${n}`, in: 'query', required: false, schema: { type: 'string' } })
}
export function removeParam(op: Node, index: number) {
  op.parameters.splice(index, 1)
  if (!op.parameters.length) delete op.parameters
}
export function setParam(op: Node, index: number, patch: Partial<Pick<ParamRow, 'name' | 'in' | 'required' | 'type' | 'description'>>) {
  const p = op.parameters?.[index]
  if (!isObj(p) || '$ref' in p) return
  if (patch.name !== undefined) p.name = patch.name
  if (patch.in !== undefined) { p.in = patch.in; if (patch.in === 'path') p.required = true }
  if (patch.required !== undefined) p.required = patch.in === 'path' || p.in === 'path' ? true : patch.required
  if (patch.type !== undefined) p.schema = { ...(isObj(p.schema) ? p.schema : {}), type: patch.type }
  if (patch.description !== undefined) { if (patch.description) p.description = patch.description; else delete p.description }
}

// ---------------------------------------------------------------- schemas

export interface FieldRow {
  name: string
  /** `string`, `integer`…, `array of string`, `→ Address` (a reference), `object`. */
  type: string
  required: boolean
  description: string
  /** A reference or a nested structure: shown, but changed in the Code tab. */
  readonly: boolean
  format: string
  enum: string
  pattern: string
  minLength: string
  maxLength: string
  minimum: string
  maximum: string
}

/** The object schema behind `node` (following references and one level of array), if there is a simple one. */
export function objectSchema(doc: Doc, node: unknown): { schema: Node; shared?: string; list: boolean } | undefined {
  let { node: cur, ref } = deref(doc, node)
  let list = false
  if (cur?.type === 'array') {
    list = true
    const inner = deref(doc, cur.items)
    cur = inner.node
    ref = inner.ref ?? ref
  }
  if (!cur || cur.oneOf || cur.anyOf || cur.allOf) return undefined
  if (cur.type !== undefined && cur.type !== 'object') return undefined
  return { schema: cur, shared: ref, list }
}

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))

function describeType(doc: Doc, prop: unknown): { type: string; readonly: boolean } {
  if (isObj(prop) && typeof prop.$ref === 'string') return { type: `→ ${deref(doc, prop).ref ?? prop.$ref}`, readonly: true }
  if (!isObj(prop)) return { type: 'string', readonly: true }
  if (prop.type === 'array') {
    const inner = isObj(prop.items) ? (typeof prop.items.$ref === 'string' ? `→ ${deref(doc, prop.items).ref}` : str(prop.items.type) || 'any') : 'any'
    return { type: `array of ${inner}`, readonly: true }
  }
  if (prop.oneOf || prop.anyOf || prop.allOf) return { type: 'oneOf/anyOf/allOf', readonly: true }
  const t = Array.isArray(prop.type) ? prop.type.join(' | ') : str(prop.type) || 'any'
  return { type: t, readonly: !(SCALARS as readonly string[]).includes(t) && t !== 'object' }
}

export function fieldRows(doc: Doc, schema: Node): FieldRow[] {
  const required: string[] = Array.isArray(schema.required) ? schema.required : []
  return Object.entries(isObj(schema.properties) ? schema.properties : {}).map(([name, prop]) => {
    const p = isObj(prop) ? prop : {}
    const { type, readonly } = describeType(doc, prop)
    return {
      name, type, readonly, required: required.includes(name), description: str(p.description), format: str(p.format),
      enum: Array.isArray(p.enum) ? p.enum.join(', ') : '', pattern: str(p.pattern), minLength: str(p.minLength), maxLength: str(p.maxLength),
      minimum: str(p.minimum), maximum: str(p.maximum),
    }
  })
}

export function addField(schema: Node) {
  const props: Node = (schema.properties = isObj(schema.properties) ? schema.properties : {})
  schema.type ??= 'object'
  let n = 1
  while (`field${n}` in props) n++
  props[`field${n}`] = { type: 'string' }
}

export function removeField(schema: Node, name: string) {
  if (isObj(schema.properties)) delete schema.properties[name]
  if (Array.isArray(schema.required)) {
    schema.required = schema.required.filter((r: string) => r !== name)
    if (!schema.required.length) delete schema.required
  }
}

const NUMERIC = ['integer', 'number']
const typed = (type: unknown, v: string): unknown => (NUMERIC.includes(String(type)) ? Number(v) : type === 'boolean' ? v === 'true' : v)
const setOrDrop = (o: Node, key: string, value: unknown) => {
  if (value === '' || value === undefined || (typeof value === 'number' && Number.isNaN(value))) delete o[key]
  else o[key] = value
}

export type FieldPatch = Partial<Pick<FieldRow, 'name' | 'type' | 'required' | 'description' | 'format' | 'enum' | 'pattern' | 'minLength' | 'maxLength' | 'minimum' | 'maximum'>>

export function setField(schema: Node, name: string, patch: FieldPatch) {
  const props = schema.properties
  const prop = isObj(props) ? props[name] : undefined
  if (!isObj(prop)) return
  if (patch.type !== undefined) prop.type = patch.type
  if (patch.description !== undefined) setOrDrop(prop, 'description', patch.description)
  if (patch.format !== undefined) setOrDrop(prop, 'format', patch.format)
  if (patch.pattern !== undefined) setOrDrop(prop, 'pattern', patch.pattern)
  if (patch.enum !== undefined) {
    const values = patch.enum.split(',').map((s) => s.trim()).filter(Boolean)
    if (values.length) prop.enum = values.map((v) => typed(prop.type, v))
    else delete prop.enum
  }
  for (const k of ['minLength', 'maxLength', 'minimum', 'maximum'] as const)
    if (patch[k] !== undefined) setOrDrop(prop, k, patch[k] === '' ? '' : Number(patch[k]))
  if (patch.required !== undefined) {
    const req: string[] = Array.isArray(schema.required) ? schema.required.filter((r: string) => r !== name) : []
    if (patch.required) req.push(name)
    if (req.length) schema.required = req
    else delete schema.required
  }
  if (patch.name !== undefined && patch.name !== name && patch.name && !(patch.name in props)) {
    // keep the property where it was and follow it in `required`
    schema.properties = Object.fromEntries(Object.entries(props).map(([k, v]) => [k === name ? patch.name : k, v]))
    if (Array.isArray(schema.required)) schema.required = schema.required.map((r: string) => (r === name ? patch.name : r))
  }
}

// ---------------------------------------------------------------- request body and responses

export function bodyOf(doc: Doc, op: Node): { media: string; holder: Node; required: boolean; request: Node } | undefined {
  const request = deref(doc, op.requestBody).node
  return request ? { ...mediaOf(request), required: !!request.required, request } : undefined
}

/** The first media type of a body or response (JSON preferred), creating nothing. */
export function mediaOf(node: Node): { media: string; holder: Node } {
  const content = isObj(node.content) ? node.content : {}
  const media = Object.keys(content).find((m) => m.includes('json')) ?? Object.keys(content)[0] ?? ''
  return { media, holder: isObj(content[media]) ? content[media] : {} }
}

export function addBody(op: Node) {
  op.requestBody = { required: false, content: { 'application/json': { schema: { type: 'object', properties: {} } } } }
}
export const removeBody = (op: Node) => { delete op.requestBody }
export function setBodyRequired(doc: Doc, op: Node, on: boolean) {
  const r = deref(doc, op.requestBody).node
  if (!r) return
  if (on) r.required = true
  else delete r.required
}

export interface ResponseRow { status: string; description: string; media: string; hasSchema: boolean }
export function responseRows(doc: Doc, op: Node): ResponseRow[] {
  return Object.entries(isObj(op.responses) ? op.responses : {}).map(([status, raw]) => {
    const r = deref(doc, raw).node ?? {}
    const { media, holder } = mediaOf(r)
    return { status, description: str(r.description), media, hasSchema: isObj(holder.schema) }
  })
}
export function responseNode(doc: Doc, op: Node, status: string): Node | undefined {
  return deref(doc, isObj(op.responses) ? op.responses[status] : undefined).node
}
export function addResponse(op: Node, status: string) {
  op.responses = isObj(op.responses) ? op.responses : {}
  if (!(status in op.responses)) op.responses[status] = { description: 'Response' }
}
export function removeResponse(op: Node, status: string) {
  if (isObj(op.responses)) delete op.responses[status]
}
export function setResponseDescription(doc: Doc, op: Node, status: string, text: string) {
  const r = responseNode(doc, op, status)
  if (r) r.description = text
}
export function addResponseBody(doc: Doc, op: Node, status: string) {
  const r = responseNode(doc, op, status)
  if (r) r.content = { 'application/json': { schema: { type: 'object', properties: {} } } }
}
export function removeResponseBody(doc: Doc, op: Node, status: string) {
  const r = responseNode(doc, op, status)
  if (r) delete r.content
}
