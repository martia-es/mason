export type Status = 'draft' | 'published' | 'deprecated' | 'retired'
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
export type RuleId =
  | 'operation-summary'
  | 'request-example'
  | 'pagination'
  | 'error-responses'
  | 'security'
  | 'operation-id'

/** One row of a schema's field table (`address.city`, `items[].sku`…). */
export interface FieldRow {
  path: string
  type: string
  required: boolean
  description: string
  constraints: string[]
}

/** A parameter as the contract declares it. */
export interface OpParam {
  name: string
  loc: 'path' | 'query' | 'header' | 'cookie'
  type: string
  req: boolean
  desc: string
  example?: unknown
}

/** What the contract says about one operation. Only present when the data comes from the service. */
export interface OpDoc {
  description: string
  params: OpParam[]
  body?: { mediaType: string; mediaTypes: string[]; required: boolean; example: unknown; from: 'contract' | 'generated'; fields: FieldRow[] }
  responses: { status: string; description: string; mediaType: string | null; example: unknown; from: 'contract' | 'generated' | null; fields: FieldRow[] }[]
}

export interface Operation {
  method: Method
  path: string
  summary: string
  stream: boolean
  doc?: OpDoc
  operationId?: string
}

/** A lint finding: rule, index of the operation it refers to, and the server's own message if it has one. */
export type FindingRef = [string, number, string?]

export interface Version {
  v: string
  status: Status
  contractSha256?: string
  age: string
  fin: FindingRef[]
  sunset?: string
  /** Version of this same API that consumers should move to. */
  successor?: string
  testEvidence?: {
    contract_sha256: string
    covered_operations: string[]
    owner_tests_total: number
    owner_tests_passed: number
    consumer_tests_total: number
    consumer_tests_passed: number
    consumer_sample_id?: string | null
    commit?: string
    run_url?: string
    recorded_at?: string
  } | null
}

export interface Api {
  slug: string
  name: string
  desc: string
  owner: string
  tags: string[]
  status: Status
  /** Security schemes declared in the contract. */
  auth: string[]
  repoUrl: string
  /** Set when the API is in the trash (soft deleted). */
  deleted?: { at: string; by: string }
  versions: Version[]
  ops: Operation[]
}

/** What the console does when someone sends a request to an environment. */
export type Policy = 'open' | 'confirm' | 'readonly'

export interface GlobalEnv {
  name: string
  desc: string
  policy: Policy
  /** Promotion rules: only published (or deprecated) versions can be deployed here. */
  requiresPublished?: boolean
  /** Promotion rules: a version must have been deployed in this environment first. */
  requiresDeployedIn?: string
  /** Owner teams may share example data sets for the Try API console here (never in production). */
  allowsExampleSets?: boolean
}

/** How one API reaches one global environment. */
export interface Binding {
  name: string
  url: string
  /** Secret *references* per security scheme, never the secret itself. */
  creds: Record<string, string>
}

export interface VarRow {
  key: string
  secret: boolean
  /** One value per environment name. Always has an entry for every environment. */
  vals: Record<string, string>
}

export type VarScope = '*' | string

export interface Member {
  name: string
  /** Identity in the backend; needed to change or remove the membership. */
  subject?: string
  role: 'owner' | 'member'
}
/** Someone who has signed in to Mason: the people you can pick when adding a team member. */
export interface Person {
  /** What identifies them to the service (the mock uses the name). */
  subject: string
  name: string
  email: string
}
export interface Team {
  slug: string
  name: string
  members: Member[]
}

export interface Dependency {
  api: string
  target: string
  note: string
}

export type DiscussionAudience = 'team' | 'open'
export interface DiscussionMessage {
  id: string; author: string; authorName: string; body: string; createdAt: string
}
export interface DiscussionThread {
  id: string; apiSlug: string; audience: DiscussionAudience; title: string
  createdBy: string; createdByName: string; createdAt: string; messages: DiscussionMessage[]
}
export interface AppNotification {
  id: string; kind: 'discussion' | 'consumer_test'; apiSlug: string; threadId: string
  audience: DiscussionAudience; actor: string; title: string; body: string
  createdAt: string; readAt: string | null
}
export interface NotificationInbox { items: AppNotification[]; unreadCount: number }

export type Outcome =
  | 'ok'
  | 'rejected'
  | 'blocked'
  | 'rate_limited'
  | 'upstream_error'
  | 'disabled'
  | 'unavailable'
  | 'aborted'
  | 'started' // intent audited, result not recorded (in flight, or the completion write failed)

export interface AuditEvent {
  t: string
  outcome: Outcome
  slug: string
  v: string
  env: string
  method: Method
  path: string
  status: number | null
  ms: number
  who: string
}

export interface RulePolicy {
  enabled: boolean
  severity: 'error' | 'warning' | 'info'
}
export interface PolicyState {
  threshold: string
  rules: Record<string, RulePolicy>
}

export type ChangeSeverity = 'breaking' | 'warning' | 'non_breaking'

/** One semantic difference between two contracts (what it does to existing clients). */
export interface ContractChange {
  rule: string
  severity: ChangeSeverity
  location: string
  message: string
}

/** What the current contents of a draft amount to, recomputed by the service on every save. */
export interface DraftAnalysis {
  /** OpenAPI validation errors. While there are any, lint and changes are not computed. */
  errors: string[]
  lintScore: number | null
  lint: { rule: string; severity: string; location: string; message: string }[]
  breaking: number
  warnings: number
  changes: ContractChange[]
  /** The next version semver calls for, given the changes. */
  suggestedVersion: string
  /** The contract differs from the base version at all, even if only in documentation. */
  modified: boolean
}

/** An editable working copy of a published version's contract. */
export interface Draft {
  id: string
  /** Version it was opened from; the changes are measured against it. */
  base: string
  author: string
  updatedAt: string
}

export interface DraftDetail extends Draft {
  /** The contract as text (JSON, or YAML if the author typed YAML). */
  text: string
  contractSha256?: string
  analysis: DraftAnalysis
}

/** The version in force in an environment. */
export interface Deployment {
  env: string
  version: string
  by: string
  at: string
}
