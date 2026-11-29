import type {
  Api, AuditEvent, Binding, Dependency, GlobalEnv, Person, Policy, PolicyState, Status, Team, VarRow, VarScope,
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
  body?: unknown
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

/**
 * Everything the UI needs from the backend. The in-memory implementation below
 * mirrors the mock; an HTTP implementation against `services/catalog` can replace
 * it without touching a single component.
 */
export interface Repository {
  listApis(): Promise<Api[]>
  updateApi(slug: string, patch: ApiPatch): Promise<Api>
  advanceApi(slug: string, target: Status): Promise<Api>
  /** Soft delete: hidden everywhere, restorable, audited. */
  deleteApi(slug: string): Promise<void>
  restoreApi(slug: string): Promise<void>
  listDeletedApis(): Promise<Api[]>
  advanceVersion(slug: string, v: string, target: Status, meta?: { sunset: string; successor: string }): Promise<Api>
  /** `contract` is the original OpenAPI text; the rest is what the UI already parsed from it. */
  importVersion(input: ImportInput): Promise<Api>
  /** Downloads an OpenAPI document from a public URL (or its docs page) as text, without saving anything. */
  fetchContract(url: string): Promise<{ sourceUrl: string; text: string }>

  listEnvs(): Promise<GlobalEnv[]>
  createEnv(env: GlobalEnv): Promise<void>
  updateEnv(name: string, patch: Partial<Pick<GlobalEnv, 'desc' | 'policy'>>): Promise<void>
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
  addDep(d: Dependency): Promise<void>
  removeDep(api: string, target: string): Promise<void>

  listAudit(): Promise<AuditEvent[]>
  addAudit(e: Omit<AuditEvent, 't' | 'who'>): Promise<void>

  /** Sends through the service's proxy. Absent in the in-memory mock, where the console simulates. */
  tryOperation?(input: TryInput): Promise<TryOutput>
  streamOperation?(input: TryInput, on: (e: TryStreamEvent) => void, signal: AbortSignal): Promise<void>

  /** True when policies are managed as code in the service and cannot be edited from the UI. */
  readonly policiesReadOnly?: boolean
  listPolicies(): Promise<Record<string, PolicyState>>
  savePolicy(scope: string, p: PolicyState): Promise<void>
}

const wait = () => new Promise((r) => setTimeout(r, 25))
const clone = <T>(x: T): T => structuredClone(x)

export function createMemoryRepository(seed: SeedState = createSeed(), opts: { onChange?: (state: SeedState) => void } = {}): Repository {
  const s = seed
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
    async addDep(d) { await wait(); s.deps.push(d) },
    async removeDep(a, target) { await wait(); s.deps = s.deps.filter((d) => !(d.api === a && d.target === target)) },

    async listAudit() { await wait(); return clone(s.audit) },
    async addAudit(e) {
      s.audit.unshift({ ...e, t: new Date().toTimeString().slice(0, 8), who: '10.2.4.18' })
    },

    async listPolicies() { await wait(); return clone(s.policies) },
    async savePolicy(scope, p) { await wait(); s.policies[scope] = clone(p) },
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
