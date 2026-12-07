/**
 * Guided API designer. Each resource is expanded by the catalog service and the resulting
 * OpenAPI documents are merged here so one guided design can describe a whole API.
 */
import { problems, type Endpoint, type Model } from './builder'

export type PatternKind = 'crud' | 'async_job' | 'action' | 'custom'
export type CrudOp = 'list' | 'get' | 'create' | 'update' | 'delete'
export type FieldType = 'string' | 'integer' | 'number' | 'boolean' | 'date' | 'datetime' | 'uuid' | 'enum'

export const FIELD_TYPES: FieldType[] = ['string', 'integer', 'number', 'boolean', 'date', 'datetime', 'uuid', 'enum']
export const CRUD_OPS: { op: CrudOp; label: string }[] = [
  { op: 'list', label: 'List' }, { op: 'get', label: 'Get one' }, { op: 'create', label: 'Create' }, { op: 'update', label: 'Update' }, { op: 'delete', label: 'Delete' },
]
export const PATTERNS: { kind: PatternKind; title: string; blurb: string; basis: string }[] = [
  { kind: 'crud', title: 'Resource (CRUD)', blurb: 'Create, read, update, delete and list a resource.',
    basis: 'Classic REST over HTTP semantics (RFC 9110): collection and item paths, 201 on create, 204 on delete. Pagination uses the common limit/offset convention.' },
  { kind: 'async_job', title: 'Async job', blurb: 'Start work, get a 202 and poll its status. Optionally cancel it.',
    basis: 'Long-running operation from RFC 9110 and the Microsoft REST API Guidelines: 202 Accepted with a Location header, poll with GET, cancel with DELETE (409 once finished).' },
  { kind: 'action', title: 'Action', blurb: 'One operation that is not plain CRUD, like cancel or mark as shipped.',
    basis: 'Custom method from Google AIP-136: POST /{resource}/{id}:{verb}.' },
  { kind: 'custom', title: 'Custom', blurb: 'Write each request yourself and paste JSON examples to infer models.',
    basis: 'No template: plain OpenAPI 3.1 built from the requests and models you define.' },
]

export interface PField { name: string; type: FieldType; required: boolean; /** comma-separated, only for enum */ values: string }
export const newPField = (): PField => ({ name: '', type: 'string', required: false, values: '' })

export interface GuidedResource {
  id: string
  pattern: PatternKind
  resource: string
  verb: string
  ops: CrudOp[]
  fields: PField[]
  inputFields: PField[]
  resultFields: PField[]
  cancellable: boolean
  /** Hand-written requests and models, only for the custom pattern. */
  models: Model[]
  endpoints: Endpoint[]
}

export interface GuidedForm {
  title: string
  version: string
  desc: string
  resources: GuidedResource[]
}

export const newGuidedResource = (id = 'resource-1', pattern: PatternKind = 'crud'): GuidedResource => ({
  id, pattern, models: [], endpoints: [], resource: '', verb: '', ops: CRUD_OPS.map((o) => o.op),
  fields: [], inputFields: [], resultFields: [], cancellable: true,
})

export const emptyGuided = (pattern: PatternKind = 'crud'): GuidedForm => ({
  title: '', version: '1.0.0', desc: '', resources: [newGuidedResource('resource-1', pattern)],
})

const wireField = (f: PField) => ({
  name: f.name.trim(), type: f.type, required: f.required,
  enum: f.type === 'enum' ? f.values.split(',').map((v) => v.trim()).filter(Boolean) : [],
})
const named = (fs: PField[]) => fs.filter((f) => f.name.trim()).map(wireField)

/** Request for POST /designer/generate for one resource. */
export function toResourceRequest(f: GuidedResource, common: Pick<GuidedForm, 'title' | 'version' | 'desc'>): Record<string, unknown> | undefined {
  if (f.pattern === 'custom' || !f.resource.trim()) return undefined
  const shared = { resource: f.resource.trim(), title: common.title.trim(), version: common.version.trim() || '1.0.0', description: common.desc.trim() }
  if (f.pattern === 'crud') return f.ops.length ? { pattern: 'crud', ...shared, operations: f.ops, fields: named(f.fields) } : undefined
  if (f.pattern === 'async_job') return { pattern: 'async_job', ...shared, cancellable: f.cancellable, input_fields: named(f.inputFields), result_fields: named(f.resultFields) }
  return f.verb.trim() ? { pattern: 'action', ...shared, verb: f.verb.trim(), input_fields: named(f.inputFields), result_fields: named(f.resultFields) } : undefined
}

/** What is still missing, in the order the user fills the form. */
export function guidedProblems(f: GuidedForm): string[] {
  const out: string[] = []
  if (!f.resources.length) out.push('Add at least one resource to the API.')
  f.resources.forEach((resource, index) => {
    const label = f.resources.length > 1 ? `Resource ${index + 1}: ` : ''
    if (resource.pattern === 'custom') {
      // Title and version are checked once for the whole API below.
      out.push(...problems({ title: 'api', version: '1.0.0', desc: '', models: resource.models, endpoints: resource.endpoints }).map((p) => label + p))
      return
    }
    if (!resource.resource.trim()) out.push(`${label}name the resource, for example “Products”.`)
    if (resource.pattern === 'action' && !resource.verb.trim()) out.push(`${label}say what the action does, for example “cancel”.`)
    if (resource.pattern === 'crud' && !resource.ops.length) out.push(`${label}select at least one operation.`)
  })
  if (!/^\d+\.\d+\.\d+/.test(f.version)) out.push('Version should look like 1.0.0.')
  return out
}

/** Merge generated resource contracts while retaining each resource's paths and schemas. */
export function mergeContracts(contracts: Record<string, unknown>[], title: string, version: string, description: string): string {
  const merged: Record<string, any> = {
    openapi: '3.1.0',
    info: { title: title.trim() || 'New API', version: version.trim() || '1.0.0', description: description.trim() },
    tags: [], paths: {}, components: { schemas: {} },
  }
  const tags = new Map<string, unknown>()
  for (const contract of contracts) {
    const paths = contract.paths as Record<string, unknown> | undefined
    const schemas = (contract.components as { schemas?: Record<string, unknown> } | undefined)?.schemas
    if (paths) for (const [path, value] of Object.entries(paths)) {
      if (merged.paths[path]) throw new Error(`Two resources generate the same path: ${path}`)
      merged.paths[path] = value
    }
    if (schemas) for (const [name, value] of Object.entries(schemas)) {
      if (name === 'Error' && merged.components.schemas.Error) continue
      if (merged.components.schemas[name]) throw new Error(`Two resources generate the same schema: ${name}`)
      merged.components.schemas[name] = value
    }
    for (const tag of (contract.tags as { name?: string }[] | undefined) ?? []) if (tag.name && !tags.has(tag.name)) tags.set(tag.name, tag)
  }
  merged.tags = [...tags.values()]
  return `${JSON.stringify(merged, null, 2)}\n`
}

/**
 * Add a generated resource to an existing contract. Existing definitions are never overwritten:
 * a path may gain methods, but a repeated operation, operationId or a different schema is refused.
 */
export function addToContract(contract: Record<string, unknown>, generated: Record<string, unknown>): Record<string, unknown> {
  const doc = structuredClone(contract) as Record<string, any>
  const add = generated as Record<string, any>
  const paths: Record<string, any> = (doc.paths ??= {})
  const ids = new Set(Object.values<any>(paths).flatMap((item) => Object.values<any>(item).map((op) => op?.operationId).filter(Boolean)))
  for (const [path, item] of Object.entries<any>(add.paths ?? {})) {
    for (const [key, op] of Object.entries<any>(item)) {
      if (key === 'parameters') continue
      if (paths[path]?.[key]) throw new Error(`${key.toUpperCase()} ${path} already exists.`)
      if (op?.operationId && ids.has(op.operationId)) throw new Error(`The operationId ${op.operationId} is already used.`)
    }
    paths[path] = { ...item, ...paths[path] }
  }
  for (const [name, schema] of Object.entries<any>(add.components?.schemas ?? {})) {
    const schemas: Record<string, any> = ((doc.components ??= {}).schemas ??= {})
    if (!schemas[name]) schemas[name] = schema
    else if (name !== 'Error' && JSON.stringify(schemas[name]) !== JSON.stringify(schema)) throw new Error(`A different schema named ${name} already exists.`)
  }
  const tags: { name?: string }[] = add.tags ?? []
  const fresh = tags.filter((tag) => !(doc.tags ?? []).some((t: { name?: string }) => t.name === tag.name))
  if (fresh.length) doc.tags = [...(doc.tags ?? []), ...fresh]
  return doc
}
