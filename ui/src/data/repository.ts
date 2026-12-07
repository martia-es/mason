import type {
  Api, AuditEvent, Binding, ContractChange, Deployment, Dependency, DiscussionAudience, DiscussionThread, Draft, DraftDetail, GlobalEnv, NotificationInbox, Person, Policy, PolicyState, Status, Team, VarRow, VarScope,
} from '../domain/types'
import { NEXT } from '../domain/rules'
import { createSeed, type SeedState } from './seed'

/** One request to send through Mason's proxy (`/try`). The path is the template from the contract. */
export interface TryInput {
  slug: string
  version: string
  env: string
  method: string
  path: string
  pathParams: Record<string, string>
  query: Record<string, string>
  headers: Record<string, string>
  /** JSON, or a string sent as plain text. At most one of `body`, `form` and `multipart`. */
  body?: unknown
  /** application/x-www-form-urlencoded */
  form?: Record<string, string | string[]>
  /** multipart/form-data: text parts, or files as base64. */
  multipart?: ({ name: string; value: string } | { name: string; content_base64: string; filename: string; content_type?: string })[]
}
export interface TryOutput {
  status: number
  ms: number
  headers: Record<string, string>
  /** Text as received (secrets already masked by the service); empty for binary responses. */
  body: string
  binary: boolean
  truncated: boolean
  request: { method: string; url: string; headers: Record<string, string> }
}
export type TryStreamEvent =
  | { kind: 'start'; status: number; contentType: string }
  | { kind: 'chunk'; text: string }
  | { kind: 'end'; ms: number; bytes: number; truncated: boolean }
  | { kind: 'error'; message: string }

export type ApiPatch = Partial<Pick<Api, 'name' | 'desc' | 'tags' | 'repoUrl'>>

export interface ImportInput {
  slug: string
  owner: string
  name: string
  desc: string
  v: string
  auth: string[]
  ops: Api['ops']
  tags: string[]
  fin: Api['versions'][number]['fin']
  contract: string
}

/** Evolving a contract: editable working copies of a published version. Only with the catalog service. */
export interface DraftsApi {
  list(slug: string): Promise<Draft[]>
  /** Opens a working copy of `base` (a published or deprecated version). */
  open(slug: string, base: string): Promise<DraftDetail>
  get(slug: string, id: string): Promise<DraftDetail>
  /** Saves the text (JSON or YAML) even if it is not a valid contract yet; the analysis says why. */
  save(slug: string, id: string, text: string): Promise<DraftDetail>
  discard(slug: string, id: string): Promise<void>
  /** Creates the version from the draft, publishes it and discards the draft. */
  publish(slug: string, id: string, evidence?: TestEvidence): Promise<void>
}

export interface TestEvidence {
  contract_sha256: string
  covered_operations: string[]
  owner_tests_total: number
  owner_tests_passed: number
  consumer_tests_total?: number
  consumer_tests_passed?: number
  consumer_test_ids_sampled?: string[]
  consumer_test_ids_passed?: string[]
  consumer_sample_id?: string
  commit?: string
  run_url?: string
}

/** Which version each environment serves. Only with the catalog service. */
export interface DeploymentsApi {
  current(slug: string): Promise<Deployment[]>
  /** Makes `version` the one in force in `env`; the service refuses it when the environment's rules do. */
  promote(slug: string, env: string, version: string): Promise<{ changed: boolean; previous?: string }>
}

export interface ConsumerTestCase {
  id: string
  submitted_by: string
  method: string
  path: string
  request: { path_params: Record<string, string>; query: Record<string, string | string[]>; body: unknown }
  expected_status: number
  expected_body: unknown
  approved: boolean
  created_at: string | null
}
export interface ConsumerTestInput {
  method: string
  path: string
  path_params: Record<string, string>
  query: Record<string, string | string[]>
  body: unknown
  expected_status: number
  expected_body: unknown
}
export interface ConsumerTestsApi {
  list(slug: string): Promise<ConsumerTestCase[]>
  submit(slug: string, input: ConsumerTestInput): Promise<ConsumerTestCase>
  approve(slug: string, id: string): Promise<ConsumerTestCase>
  remove(slug: string, id: string): Promise<void>
}

/** Known-good request values for one operation in one environment, curated by the API's owner team. */
export interface ExampleSet {
  id: string
  environment: string
  method: string
  /** Contract template, e.g. /orders/{id}. */
  path: string
  name: string
  description: string
  path_params: Record<string, string>
  query: Record<string, string>
  headers: Record<string, string>
  body: unknown
  updated_by: string
  updated_at: string | null
}
export type ExampleSetInput = Omit<ExampleSet, 'id' | 'updated_by' | 'updated_at'>
export interface ExampleSetsApi {
  /** Only sets of environments that allow them: the service hides the rest. */
  list(slug: string): Promise<ExampleSet[]>
  create(slug: string, input: ExampleSetInput): Promise<ExampleSet>
  update(slug: string, id: string, input: ExampleSetInput): Promise<ExampleSet>
  remove(slug: string, id: string): Promise<void>
}

/** What undoes a step when a later one fails and the failing step says `compensate`. */
export interface StepCompensation { api_slug: string; version?: string | null; operation_id: string; input_mapping: Record<string, unknown> }
export interface WorkflowStep { id: string; api_slug: string; version?: string; operation_id: string; name: string; input_mapping: Record<string, unknown>; on_error: 'fail' | 'continue' | 'compensate'; compensation?: StepCompensation | null }
export interface WorkflowStepResult { step_id: string; name: string; kind: 'step' | 'compensation'; status: 'succeeded' | 'failed' | 'skipped'; api_slug: string; version: string; operation_id: string; http_status: number | null; duration_ms: number; error: string | null }
export type WorkflowRunStatus = 'running' | 'succeeded' | 'failed' | 'partial' | 'compensated' | 'interrupted'
export interface WorkflowRun { id: string; workflow_id: string; workflow_name: string; environment: string; status: WorkflowRunStatus; started_by: string; started_at: string; finished_at: string | null; input_keys: string[]; results: WorkflowStepResult[] }
export interface Workflow { id: string; name: string; description: string; steps: WorkflowStep[]; status: 'draft' | 'active'; owner_team_id?: string; can_edit?: boolean }

/**
 * Everything the UI needs from the backend. The in-memory implementation below
 * mirrors the mock; an HTTP implementation against `services/catalog` can replace
 * it without touching a single component.
 */
export interface VersionDiff { breaking: number; warnings: number; changes: ContractChange[] }

export interface Repository {
  consumerTests?: ConsumerTestsApi
  exampleSets?: ExampleSetsApi
  listApis(): Promise<Api[]>
  updateApi(slug: string, patch: ApiPatch): Promise<Api>
  advanceApi(slug: string, target: Status): Promise<Api>
  /** Soft delete: hidden everywhere, restorable, audited. */
  deleteApi(slug: string): Promise<void>
  restoreApi(slug: string): Promise<void>
  listDeletedApis(): Promise<Api[]>
  advanceVersion(slug: string, v: string, target: Status, meta?: { sunset: string; successor: string }, evidence?: TestEvidence): Promise<Api>
  /** `contract` is the original OpenAPI text; the rest is what the UI already parsed from it. */
  importVersion(input: ImportInput): Promise<Api>
  /** Downloads an OpenAPI document from a public URL (or its docs page) as text, without saving anything. */
  fetchContract(url: string): Promise<{ sourceUrl: string; text: string }>
  /** A version's stored contract as canonical JSON text (sorted keys), for line diffs. Absent in the in-memory mock. */
  versionContract?(slug: string, v: string): Promise<string>
  /** Replace only an unpublished draft; expected hash prevents overwriting another edit. */
  updateDraftVersion?(slug: string, v: string, contract: string, expectedHash: string): Promise<void>
  /** Semantic changes from one version to another, as the service classifies them. Absent in the in-memory mock. */
  versionDiff?(slug: string, from: string, to: string): Promise<VersionDiff>

  listEnvs(): Promise<GlobalEnv[]>
  createEnv(env: GlobalEnv): Promise<void>
  updateEnv(name: string, patch: Partial<Pick<GlobalEnv, 'desc' | 'policy' | 'requiresPublished' | 'requiresDeployedIn' | 'allowsExampleSets'>>): Promise<void>
  deleteEnv(name: string): Promise<void>

  listBindings(): Promise<Record<string, Binding[]>>
  saveBinding(slug: string, b: Binding): Promise<void>
  removeBinding(slug: string, name: string): Promise<void>

  listVars(): Promise<Record<string, VarRow[]>>
  addVar(scope: VarScope, key: string, secret: boolean, env?: string, value?: string): Promise<void>
  setVar(scope: VarScope, key: string, env: string, value: string): Promise<void>
  removeVar(scope: VarScope, key: string): Promise<void>

  listTeams(): Promise<Team[]>
  createTeam(slug: string, name: string): Promise<void>
  /** People who can be added to a team, optionally filtered by name or email. */
  listUsers(query?: string): Promise<Person[]>
  /** `name` is the person's `subject` (see listUsers); the mock uses the display name. */
  addMember(team: string, name: string, role: 'owner' | 'member'): Promise<void>
  removeMember(team: string, index: number): Promise<void>

  listDeps(): Promise<Dependency[]>
  listDiscussions(slug: string, audience: DiscussionAudience): Promise<DiscussionThread[]>
  createDiscussion(slug: string, audience: DiscussionAudience, title: string, body: string): Promise<DiscussionThread>
  replyDiscussion(slug: string, threadId: string, body: string): Promise<DiscussionThread>
  listNotifications(): Promise<NotificationInbox>
  markNotificationRead(id: string): Promise<void>
  addDep(d: Dependency): Promise<void>
  removeDep(api: string, target: string): Promise<void>

  listAudit(): Promise<AuditEvent[]>
  addAudit(e: Omit<AuditEvent, 't' | 'who'>): Promise<void>

  /** Sends through the service's proxy. Absent in the in-memory mock, where the console simulates. */
  tryOperation?(input: TryInput): Promise<TryOutput>
  streamOperation?(input: TryInput, on: (e: TryStreamEvent) => void, signal: AbortSignal): Promise<void>

  /** Absent in the in-memory mock: the UI hides contract evolution there. */
  drafts?: DraftsApi
  /** Expands a design pattern into an OpenAPI contract (JSON text). Absent in the in-memory mock. */
  designer?: { generate(request: Record<string, unknown>): Promise<string> }
  deployments?: DeploymentsApi
  workflows?: { list(): Promise<Workflow[]>; save(workflow: Omit<Workflow, 'id'> & { id?: string }): Promise<Workflow>; remove(id: string): Promise<void>
    /** Execution happens in the service; absent in the in-memory mock. */
    run?(id: string, environment: string, inputs: Record<string, unknown>): Promise<WorkflowRun>
    getRun?(id: string, runId: string): Promise<WorkflowRun>
  }

  listPolicies(): Promise<Record<string, PolicyState>>
}

const wait = () => new Promise((r) => setTimeout(r, 25))
const clone = <T>(x: T): T => structuredClone(x)

export function createMemoryRepository(seed: SeedState = createSeed(), opts: { onChange?: (state: SeedState) => void } = {}): Repository {
  const s = seed
  const discussionRows: DiscussionThread[] = []
  const workflowRows: Workflow[] = (() => { try { return JSON.parse(globalThis.localStorage?.getItem('mason.workflows.v1') ?? '[]') as Workflow[] } catch { return [] } })()
  const saveWorkflowRows = () => { try { globalThis.localStorage?.setItem('mason.workflows.v1', JSON.stringify(workflowRows)) } catch { /* local storage unavailable */ } }
  const makeId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const api = (slug: string) => {
    const a = s.apis.find((x) => x.slug === slug)
    if (!a) throw new Error(`No API called “${slug}”.`)
    return a
  }
  const allRows = () => Object.values(s.vars).flat()

  const repo: Repository = {
    async listApis() { await wait(); return clone(s.apis.filter((a) => !a.deleted)) },
    async listDeletedApis() { await wait(); return clone(s.apis.filter((a) => a.deleted)) },
    async deleteApi(slug) {
      await wait(); const a = api(slug)
      if (a.status === 'published') throw new Error('A published API has consumers: deprecate it first.')
      a.deleted = { at: new Date().toISOString(), by: 'You' }
    },
    async restoreApi(slug) { await wait(); delete api(slug).deleted },
    async updateApi(slug, patch) { await wait(); Object.assign(api(slug), patch); return clone(api(slug)) },
    async advanceApi(slug, target) {
      await wait(); const a = api(slug)
      if (NEXT[a.status] !== target) throw new Error(`An API can’t go from ${a.status} to ${target}.`)
      a.status = target; return clone(a)
    },
    async advanceVersion(slug, v, target, meta) {
      await wait(); const a = api(slug); const ver = a.versions.find((x) => x.v === v)
      if (!ver) throw new Error('Unknown version')
      if (NEXT[ver.status] !== target) throw new Error(`A version can’t go from ${ver.status} to ${target}.`)
      if (target === 'deprecated' && meta) { ver.sunset = meta.sunset; ver.successor = meta.successor }
      ver.status = target
      return clone(a)
    },
    async fetchContract() {
      await wait()
      throw new Error('Importing from a URL needs the catalog service. Run “make dev” instead of the mock.')
    },
    async importVersion(i) {
      await wait()
      let a = s.apis.find((x) => x.slug === i.slug)
      if (!a) {
        a = { slug: i.slug, name: i.name, desc: i.desc, owner: i.owner, tags: i.tags, status: 'draft', auth: i.auth, repoUrl: '', versions: [], ops: i.ops }
        s.apis.push(a)
      }
      if (a.versions.some((x) => x.v === i.v)) throw new Error(`Version ${i.v} already exists.`)
      a.versions.unshift({ v: i.v, status: 'draft', age: 'now', fin: i.fin })
      a.ops = i.ops
      return clone(a)
    },

    async listEnvs() { await wait(); return clone(s.envs) },
    async createEnv(env) {
      await wait()
      if (s.envs.some((e) => e.name === env.name)) throw new Error('That name already exists.')
      s.envs.push(env)
      allRows().forEach((r) => { r.vals[env.name] = '' }) // every key exists in every environment
    },
    async updateEnv(name, patch) { await wait(); Object.assign(s.envs.find((e) => e.name === name) ?? {}, patch) },
    async deleteEnv(name) {
      await wait()
      if (Object.values(s.bindings).some((l) => l.some((b) => b.name === name))) throw new Error('Still used by an API.')
      s.envs = s.envs.filter((e) => e.name !== name)
      allRows().forEach((r) => { delete r.vals[name] })
    },

    async listBindings() { await wait(); return clone(s.bindings) },
    async saveBinding(slug, b) {
      await wait()
      const list = (s.bindings[slug] ||= [])
      const i = list.findIndex((x) => x.name === b.name)
      if (i >= 0) list[i] = clone(b); else list.push(clone(b))
      const order = s.envs.map((e) => e.name)
      list.sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name))
    },
    async removeBinding(slug, name) { await wait(); s.bindings[slug] = (s.bindings[slug] ?? []).filter((b) => b.name !== name) },

    async listVars() { await wait(); return clone(s.vars) },
    async addVar(scope, key, secret, env, value) {
      await wait()
      const rows = (s.vars[scope] ||= [])
      if (rows.some((r) => r.key === key)) throw new Error('That key already exists here.')
      rows.push({ key, secret, vals: Object.fromEntries(s.envs.map((e) => [e.name, e.name === env ? (value ?? '') : ''])) })
    },
    async setVar(scope, key, env, value) {
      await wait()
      const r = (s.vars[scope] ?? []).find((x) => x.key === key)
      if (r) r.vals[env] = value
    },
    async removeVar(scope, key) { await wait(); s.vars[scope] = (s.vars[scope] ?? []).filter((r) => r.key !== key) },

    async listTeams() { await wait(); return clone(s.teams) },
    async createTeam(slug, name) {
      await wait()
      if (s.teams.some((x) => x.slug === slug)) throw new Error(`Team '${slug}' already exists.`)
      s.teams.push({ slug, name, members: [] })
    },
    async listUsers(query = '') {
      await wait()
      const q = query.trim().toLowerCase()
      const names = [...new Set(s.teams.flatMap((t) => t.members.map((m) => m.name)))].sort()
      return names.filter((n) => !q || n.toLowerCase().includes(q)).map((n) => ({ subject: n, name: n, email: '' }))
    },
    async addMember(team, name, role) {
      await wait()
      const t = s.teams.find((x) => x.slug === team)!
      if (t.members.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new Error('That person is already on the team.')
      t.members.push({ name, role })
    },
    async removeMember(team, index) { await wait(); s.teams.find((x) => x.slug === team)!.members.splice(index, 1) },

    async listDeps() { await wait(); return clone(s.deps) },
    async listDiscussions(slug, audience) {
      await wait(); return clone(discussionRows.filter((thread) => thread.apiSlug === slug && thread.audience === audience))
    },
    async createDiscussion(slug, audience, title, body) {
      await wait()
      const now = new Date().toISOString()
      const thread: DiscussionThread = {
        id: makeId(), apiSlug: slug, audience, title, createdBy: 'you', createdByName: 'You', createdAt: now,
        messages: [{ id: makeId(), author: 'you', authorName: 'You', body, createdAt: now }],
      }
      discussionRows.unshift(thread)
      return clone(thread)
    },
    async replyDiscussion(slug, threadId, body) {
      await wait()
      const thread = discussionRows.find((item) => item.apiSlug === slug && item.id === threadId)
      if (!thread) throw new Error('Discussion not found.')
      thread.messages.push({ id: makeId(), author: 'you', authorName: 'You', body, createdAt: new Date().toISOString() })
      return clone(thread)
    },
    async listNotifications(): Promise<NotificationInbox> { await wait(); return { items: [], unreadCount: 0 } },
    async markNotificationRead(_id: string) { await wait() },
    async addDep(d) { await wait(); s.deps.push(d) },
    async removeDep(a, target) { await wait(); s.deps = s.deps.filter((d) => !(d.api === a && d.target === target)) },

    async listAudit() { await wait(); return clone(s.audit) },
    async addAudit(e) {
      s.audit.unshift({ ...e, t: new Date().toTimeString().slice(0, 8), who: '10.2.4.18' })
    },

    async listPolicies() { await wait(); return clone(s.policies) },
    workflows: {
      async list() { await wait(); return clone(workflowRows) },
      async save(w) {
        await wait()
        const row = { ...clone(w), id: w.id ?? makeId(), status: w.status ?? 'draft' as const }
        const index = workflowRows.findIndex((x) => x.id === row.id)
        if (index >= 0) workflowRows[index] = row; else workflowRows.unshift(row)
        saveWorkflowRows()
        return clone(row)
      },
      async remove(id) { await wait(); const index = workflowRows.findIndex((x) => x.id === id); if (index >= 0) workflowRows.splice(index, 1); saveWorkflowRows() },
    },
  }
  if (!opts.onChange) return repo
  // Tell the caller after every write so it can persist the state.
  const onChange = opts.onChange
  return Object.fromEntries(
    Object.entries(repo).map(([name, fn]) => [name, name.startsWith('list') ? fn : async (...args: unknown[]) => { const r = await (fn as (...a: unknown[]) => Promise<unknown>)(...args); onChange(s); return r }]),
  ) as unknown as Repository
}

export type { Policy }

let current: Repository = createMemoryRepository()
export const repo = (): Repository => current
/** Used by tests (and, later, to plug the HTTP implementation). */
export const setRepository = (r: Repository) => { current = r }
