import type { Api, RuleId, Status, Version } from './types'

export const RULE_TEXT: Record<RuleId, (op: string) => string> = {
  'operation-summary': (o) => `${o} has no summary.`,
  'request-example': (o) => `${o} has no request example.`,
  pagination: (o) => `${o} returns a list without pagination parameters.`,
  'error-responses': (o) => `${o} declares no 4xx or 5xx response.`,
  security: (o) => `${o} has no security requirement.`,
  'operation-id': (o) => `${o} has no operationId.`,
}

export const RULES_META: { id: RuleId; label: string }[] = [
  { id: 'operation-summary', label: 'Operation summary' },
  { id: 'operation-id', label: 'Operation ID format' },
  { id: 'error-responses', label: 'Error responses' },
  { id: 'security', label: 'Security requirement' },
  { id: 'pagination', label: 'Pagination on list operations' },
  { id: 'request-example', label: 'Request examples' },
]

export const STATUS: Record<Status, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'st-draft' },
  published: { label: 'Published', cls: 'st-published' },
  deprecated: { label: 'Deprecated', cls: 'st-deprecated' },
  retired: { label: 'Retired', cls: 'st-retired' },
}
export const STATUS_ORDER: Status[] = ['draft', 'published', 'deprecated', 'retired']
export const NEXT: Record<Status, Status | null> = {
  draft: 'published',
  published: 'deprecated',
  deprecated: 'retired',
  retired: null,
}
export const NEXT_VERB: Record<string, string> = {
  published: 'Publish',
  deprecated: 'Deprecate',
  retired: 'Retire',
}

export const latestPub = (a: Api): Version | null =>
  a.versions.find((v) => v.status === 'published') ?? null
export const shown = (a: Api): Version => latestPub(a) ?? a.versions[0]

export const score = (v: Version) => 100 - 5 * v.fin.length
export const scoreCls = (n: number) => (n >= 90 ? 'hi' : n >= 75 ? 'mid' : 'lo')

export function findings(a: Api, v: Version) {
  return v.fin.map(([rule, i, message]) => {
    const op = a.ops[i]
    const own = (RULE_TEXT as Record<string, ((o: string) => string) | undefined>)[rule]
    // Prefer the server's message; fall back to our own wording for the mock data.
    return { rule, text: message ?? (own && op ? own(`${op.method} ${op.path}`) : rule) }
  })
}
