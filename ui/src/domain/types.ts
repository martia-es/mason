export type Status = 'draft' | 'published' | 'deprecated' | 'retired'
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
export type RuleId =
  | 'operation-summary'
  | 'request-example'
  | 'pagination'
  | 'error-responses'
  | 'security'
  | 'operation-id'

export interface Operation {
  method: Method
  path: string
  summary: string
  stream: boolean
}

/** A lint finding: rule, index of the operation it refers to, and the server's own message if it has one. */
export type FindingRef = [string, number, string?]

export interface Version {
  v: string
  status: Status
  age: string
  fin: FindingRef[]
  sunset?: string
  /** Version of this same API that consumers should move to. */
  successor?: string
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

export type Outcome =
  | 'ok'
  | 'rejected'
  | 'blocked'
  | 'rate_limited'
  | 'upstream_error'
  | 'disabled'
  | 'unavailable'
  | 'aborted'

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
