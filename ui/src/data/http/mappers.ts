import type { Api, AuditEvent, FieldRow, FindingRef, OpDoc, Operation, Outcome, Status, Version } from '../../domain/types'

/** Wire types: only the fields the UI reads from services/catalog. */
export interface ApiDto { slug: string; name: string; owner_team_id: string; description: string; lifecycle: Status; tags: string[]; repo_url: string | null; deleted_at?: string | null; deleted_by?: string | null }
export interface FindingDto { rule: string; severity: string; location: string; message: string }
export interface VersionDto {
  version: string; lifecycle: Status; contract_sha256: string; lint_score: number; lint_findings: FindingDto[]
  created_at: string; sunset: string | null; successor: string | null; test_evidence?: Version['testEvidence']
}
export interface ContractDto {
  paths?: Record<string, Record<string, { summary?: string; operationId?: string; responses?: Record<string, { content?: Record<string, unknown> }> }>>
  components?: { securitySchemes?: Record<string, unknown> }
}
/** `GET /apis/{slug}/versions/{v}/docs`: only the part the console and the docs page use. */
export interface DocsDto {
  operations: {
    method: string; path: string; description: string
    parameters: { name: string; location: string; required: boolean; description: string; type: string; example: unknown }[]
    request_body: { media_type: string; media_types: string[]; required: boolean; example: unknown; example_source: 'contract' | 'generated'; fields: FieldRow[] } | null
    responses: { status: string; description: string; media_type: string | null; example: unknown; example_source: 'contract' | 'generated' | null; fields: FieldRow[] }[]
  }[]
}
export interface AuditDto {
  at: string; action: string; outcome: string; actor: string; api_slug: string | null; version: string | null
  environment: string | null; method: string | null; path: string | null; status: number | null; duration_ms: number | null
}

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head']

/** Operations of a contract, in document order. */
export function contractOps(c: ContractDto): Operation[] {
  const ops: Operation[] = []
  for (const [path, item] of Object.entries(c.paths ?? {}))
    for (const m of HTTP_METHODS) {
      const op = item?.[m]
      if (!op) continue
      const stream = Object.values(op.responses ?? {}).some((r) => r?.content && 'text/event-stream' in r.content)
      ops.push({ method: m.toUpperCase() as Operation['method'], path, summary: op.summary ?? '', stream, operationId: op.operationId })
    }
  return ops
}

const LOCS = ['path', 'query', 'header', 'cookie']

export function toOpDoc(o: DocsDto['operations'][number]): OpDoc {
  return {
    description: o.description,
    params: o.parameters.filter((p) => LOCS.includes(p.location)).map((p) => ({ name: p.name, loc: p.location as OpDoc['params'][number]['loc'], type: p.type, req: p.required, desc: p.description, ...(p.example != null && { example: p.example }) })),
    ...(o.request_body && { body: { mediaType: o.request_body.media_type, mediaTypes: o.request_body.media_types, required: o.request_body.required, example: o.request_body.example, from: o.request_body.example_source, fields: o.request_body.fields ?? [] } }),
    responses: o.responses.map((r) => ({ status: r.status, description: r.description, mediaType: r.media_type, example: r.example, from: r.example_source, fields: r.fields ?? [] })),
  }
}

/** Puts what the docs say about each operation on the operation itself. */
export function withDocs(ops: Operation[], docs: DocsDto | undefined): Operation[] {
  if (!docs) return ops
  const by = new Map(docs.operations.map((d) => [`${d.method.toUpperCase()} ${d.path}`, d]))
  return ops.map((o) => { const d = by.get(`${o.method} ${o.path}`); return d ? { ...o, doc: toOpDoc(d) } : o })
}

export const contractAuth = (c: ContractDto) => Object.keys(c.components?.securitySchemes ?? {})

/** "now", "2 days ago", "1 week ago", "3 months ago" — the wording the UI already uses. */
export function ageOf(iso: string, now = Date.now()) {
  const days = Math.floor((now - new Date(iso).getTime()) / 86_400_000)
  if (days < 1) return 'now'
  if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`
  if (days < 30) { const w = Math.floor(days / 7); return `${w} week${w > 1 ? 's' : ''} ago` }
  const m = Math.floor(days / 30)
  return `${m} month${m > 1 ? 's' : ''} ago`
}

/** Findings point at "GET /path"; the UI points at an index in the operation list. */
export function toFindingRefs(findings: FindingDto[], ops: Operation[]): FindingRef[] {
  return findings.map((f) => {
    const i = ops.findIndex((o) => `${o.method} ${o.path}` === f.location)
    return [f.rule, Math.max(0, i), f.message]
  })
}

export function toVersion(v: VersionDto, ops: Operation[]): Version {
  return {
    v: v.version, status: v.lifecycle, contractSha256: v.contract_sha256, age: ageOf(v.created_at), fin: toFindingRefs(v.lint_findings, ops),
    ...(v.sunset ? { sunset: v.sunset } : {}), ...(v.successor ? { successor: v.successor } : {}),
    ...(v.test_evidence ? { testEvidence: v.test_evidence } : {}),
  }
}

export function toApi(a: ApiDto, versions: VersionDto[], contract: ContractDto | undefined, docs?: DocsDto): Api {
  const ops = withDocs(contract ? contractOps(contract) : [], docs)
  const newestFirst = [...versions].sort((x, y) => y.created_at.localeCompare(x.created_at))
  return {
    slug: a.slug, name: a.name, desc: a.description, owner: a.owner_team_id, tags: a.tags, status: a.lifecycle,
    auth: contract ? contractAuth(contract) : [], repoUrl: a.repo_url ?? '', ...(a.deleted_at ? { deleted: { at: a.deleted_at, by: a.deleted_by ?? '' } } : {}), ops, versions: newestFirst.map((v) => toVersion(v, ops)),
  }
}

const OUTCOMES: Outcome[] = ['ok', 'rejected', 'blocked', 'rate_limited', 'upstream_error', 'disabled', 'unavailable', 'aborted']
export function toAuditEvent(e: AuditDto): AuditEvent {
  return {
    t: new Date(e.at).toTimeString().slice(0, 8),
    outcome: (OUTCOMES as string[]).includes(e.outcome) ? (e.outcome as Outcome) : 'ok',
    slug: e.api_slug ?? '—', v: e.version ?? '—', env: e.environment ?? '—',
    method: (e.method ?? (e.action === 'api.delete' ? 'DELETE' : e.action === 'api.restore' ? 'POST' : 'GET')).toUpperCase() as AuditEvent['method'],
    path: e.path ?? (e.action.startsWith('api.') ? `/apis/${e.api_slug}${e.action === 'api.restore' ? '/restore' : ''}` : e.action),
    status: e.status, ms: e.duration_ms ?? 0, who: e.actor,
  }
}
