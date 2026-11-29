import type { Api, AuditEvent, FindingRef, Operation, Outcome, Status, Version } from '../../domain/types'

/** Wire types: only the fields the UI reads from services/catalog. */
export interface ApiDto { slug: string; name: string; owner_team_id: string; description: string; lifecycle: Status; tags: string[]; repo_url: string | null; deleted_at?: string | null; deleted_by?: string | null }
export interface FindingDto { rule: string; severity: string; location: string; message: string }
export interface VersionDto {
  version: string; lifecycle: Status; contract_sha256: string; lint_score: number; lint_findings: FindingDto[]
  created_at: string; sunset: string | null; successor: string | null
}
export interface ContractDto {
  paths?: Record<string, Record<string, { summary?: string; responses?: Record<string, { content?: Record<string, unknown> }> }>>
  components?: { securitySchemes?: Record<string, unknown> }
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
      ops.push({ method: m.toUpperCase() as Operation['method'], path, summary: op.summary ?? '', stream })
    }
  return ops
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
    v: v.version, status: v.lifecycle, age: ageOf(v.created_at), fin: toFindingRefs(v.lint_findings, ops),
    ...(v.sunset ? { sunset: v.sunset } : {}), ...(v.successor ? { successor: v.successor } : {}),
  }
}

export function toApi(a: ApiDto, versions: VersionDto[], contract: ContractDto | undefined): Api {
  const ops = contract ? contractOps(contract) : []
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
