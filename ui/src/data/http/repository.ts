import { varsFor } from '../../domain/envs'
import type { Api, AuditEvent, Binding, Dependency, GlobalEnv, Member, Person, Policy, PolicyState, RulePolicy, Team, VarRow, VarScope } from '../../domain/types'
import { createMemoryRepository, type Repository, type TryInput } from '../repository'
import { createSeed, type SeedState } from '../seed'
import type { Client } from './client'
import { toApi, toAuditEvent, type ApiDto, type AuditDto, type ContractDto, type VersionDto } from './mappers'

interface Page<T> { items: T[]; total: number }
interface EnvDto { name: string; base_url: string; credentials: Record<string, string> }
interface GlobalEnvDto { name: string; description: string; console_rule: Policy }
interface VarDto { key: string; is_secret: boolean; values: Record<string, string> }
interface PolicyDto { block_below: number | null; rules: Record<string, { enabled: boolean | null; severity: RulePolicy['severity'] | null }> }
interface TryDto {
  status: number; headers: Record<string, string>; body: string; body_encoding: 'text' | 'base64'; truncated: boolean; duration_ms: number
  request: { method: string; url: string; headers: Record<string, string> }
}
const tryBody = (i: TryInput) => ({
  environment: i.env, method: i.method, path: i.path, path_params: i.pathParams, query: i.query, headers: i.headers,
  ...(i.body !== undefined && { body: i.body }),
})
const tryPath = (i: TryInput) => `/apis/${i.slug}/versions/${i.version}/try`
interface UserDto { subject: string; email: string; name: string }
interface MemberDto { subject: string; role: Member['role']; name: string; email: string }
interface DependencyDto { api_slug: string; depends_on_slug: string; note: string }

const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g

const STATE_KEY = 'mason.local.v1'

/** localStorage can be missing or throw (private windows, blocked storage): never let that break the app. */
function read<T>(storage: Storage | undefined, key: string): T | undefined {
  try { const raw = storage?.getItem(key); return raw ? (JSON.parse(raw) as T) : undefined } catch { return undefined }
}
function write(storage: Storage | undefined, key: string, value: unknown) {
  try { storage?.setItem(key, JSON.stringify(value)) } catch { /* not persisted */ }
}

/**
 * What still lives in the browser because the service does not model it yet: lint policies and the
 * console's simulated requests. Persisted across reloads.
 */
function localState(storage: Storage | undefined) {
  const seed = createSeed()
  const saved = read<Partial<Pick<SeedState, 'envs' | 'vars' | 'policies' | 'audit'>>>(storage, STATE_KEY)
  return createMemoryRepository(
    { ...seed, ...saved, apis: [], bindings: {}, teams: [], deps: [], audit: saved?.audit ?? [] },
    { onChange: (s) => write(storage, STATE_KEY, { envs: s.envs, vars: s.vars, policies: s.policies, audit: s.audit }) },
  )
}

/**
 * Talks to services/catalog for everything it models: APIs, versions and their lifecycle, imports,
 * global and per-API environments, variables and secrets (references only), teams, dependencies
 * and the audit log. Only lint policies and the console's simulated requests stay in the browser.
 */
export function createHttpRepository(client: Client, storage: Storage | undefined = globalThis.localStorage, local: Repository = localState(storage)): Repository {
  // Contracts are immutable per (api, version, hash), so each is downloaded once.
  const contracts = new Map<string, Promise<ContractDto>>()

  async function allApiDtos(): Promise<ApiDto[]> {
    const out: ApiDto[] = []
    for (let offset = 0; ; offset += 100) {
      const page = await client.get<Page<ApiDto>>(`/apis?limit=100&offset=${offset}`)
      out.push(...page.items)
      if (out.length >= page.total || !page.items.length) return out
    }
  }

  async function load(dto: ApiDto): Promise<Api> {
    const versions = await client.get<VersionDto[]>(`/apis/${dto.slug}/versions`)
    const newest = [...versions].sort((a, b) => b.created_at.localeCompare(a.created_at))
    const shown = newest.find((v) => v.lifecycle === 'published') ?? newest[0]
    let contract: Promise<ContractDto> | undefined
    if (shown) {
      const key = `${dto.slug}@${shown.version}#${shown.contract_sha256}`
      if (!contracts.has(key)) contracts.set(key, client.get<{ contract: ContractDto }>(`/apis/${dto.slug}/versions/${shown.version}`).then((d) => d.contract))
      contract = contracts.get(key)
    }
    return toApi(dto, versions, await contract)
  }
  const loadOne = async (slug: string) => load(await client.get<ApiDto>(`/apis/${slug}`))

  const envOrder = async () => (await self.listEnvs()).map((e) => e.name)

  async function bindingsOf(slug: string): Promise<Binding[]> {
    const list = await client.get<EnvDto[]>(`/apis/${slug}/environments`)
    return list.map((e) => ({ name: e.name, url: e.base_url, creds: e.credentials })) // url keeps its {{KEY}}
  }

  const varPath = (scope: VarScope, key?: string) => `${scope === '*' ? '' : `/apis/${scope}`}/variables${key ? `/${key}` : ''}`
  const toRow = (d: VarDto): VarRow => ({ key: d.key, secret: d.is_secret, vals: d.values })
  const varsOf = async (scope: VarScope) => (await client.get<VarDto[]>(varPath(scope))).map(toRow)

  const self: Repository = {
    ...local,

    async listApis() { return Promise.all((await allApiDtos()).map(load)) },
    async listDeletedApis() {
      const page = await client.get<Page<ApiDto>>('/apis?deleted=true&limit=100')
      return page.items.map((d) => toApi(d, [], undefined)) // the trash only needs the card, not the contract
    },
    async deleteApi(slug) { await client.del(`/apis/${slug}`) },
    async restoreApi(slug) { await client.post(`/apis/${slug}/restore`, {}) },
    async updateApi(slug, patch) {
      await client.patch(`/apis/${slug}`, {
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.desc !== undefined && { description: patch.desc }),
        ...(patch.tags !== undefined && { tags: patch.tags }),
        ...(patch.repoUrl !== undefined && { repo_url: patch.repoUrl || null }),
      })
      return loadOne(slug)
    },
    async advanceApi(slug, target) {
      await client.post(`/apis/${slug}/lifecycle`, { target })
      return loadOne(slug)
    },
    async advanceVersion(slug, v, target, meta) {
      await client.post(`/apis/${slug}/versions/${v}/lifecycle`, {
        target,
        ...(meta?.sunset && { sunset: meta.sunset }),
        ...(meta?.successor && { successor: meta.successor }),
      })
      return loadOne(slug)
    },
    async fetchContract(url) {
      const r = await client.post<{ source_url: string; contract: unknown }>('/contracts/fetch', { url })
      return { sourceUrl: r.source_url, text: JSON.stringify(r.contract, null, 2) }
    },
    async importVersion(i) {
      await client.post('/apis/import', { slug: i.slug, owner_team_id: i.owner, contract_yaml: i.contract })
      return loadOne(i.slug)
    },

    async listEnvs() {
      const list = await client.get<GlobalEnvDto[]>('/environments')
      return list.map((e): GlobalEnv => ({ name: e.name, desc: e.description, policy: e.console_rule }))
    },
    async createEnv(env) { await client.put(`/environments/${env.name}`, { description: env.desc, console_rule: env.policy }) },
    async updateEnv(name, patch) {
      const cur = (await self.listEnvs()).find((e) => e.name === name)
      if (!cur) throw new Error(`No environment called “${name}”.`)
      const next = { ...cur, ...patch }
      await client.put(`/environments/${name}`, { description: next.desc, console_rule: next.policy })
    },
    async deleteEnv(name) { await client.del(`/environments/${name}`) }, // the service refuses while an API uses it

    async listVars() {
      const out: Record<string, VarRow[]> = { '*': await varsOf('*') }
      const slugs = (await allApiDtos()).map((a) => a.slug)
      const own = await Promise.all(slugs.map(async (s) => [s, await varsOf(s)] as const))
      for (const [s, rows] of own) if (rows.length) out[s] = rows
      return out
    },
    async addVar(scope, key, secret, env, value) {
      await client.put(varPath(scope, key), { is_secret: secret, values: env && value ? { [env]: value } : {} })
    },
    async setVar(scope, key, env, value) {
      const row = (await varsOf(scope)).find((r) => r.key === key)
      if (!row) throw new Error(`No variable called “${key}”.`)
      await client.put(varPath(scope, key), { is_secret: row.secret, values: { ...row.vals, [env]: value } })
    },
    async removeVar(scope, key) { await client.del(varPath(scope, key)) },

    async listBindings() {
      const order = await envOrder()
      const slugs = (await allApiDtos()).map((a) => a.slug)
      const entries = await Promise.all(slugs.map(async (s) => [s, (await bindingsOf(s)).sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name))] as const))
      return Object.fromEntries(entries.filter(([, l]) => l.length))
    },
    async saveBinding(slug, b) {
      // The service keeps the template and fills {{KEY}} on every request; warn early about gaps.
      const vars = await self.listVars()
      const visible = varsFor(vars['*'] ?? [], vars[slug] ?? [])
      const keys = [...new Set([...b.url.matchAll(PLACEHOLDER)].map((m) => m[1]))]
      const missing = keys.filter((k) => !visible.find((v) => v.key === k)?.vals[b.name]).map((k) => `{{${k}}}`)
      if (missing.length) throw new Error(`Give ${missing.join(', ')} a value in ${b.name} first.`)
      await client.put(`/apis/${slug}/environments/${b.name}`, { base_url: b.url, credentials: b.creds })
    },
    async removeBinding(slug, name) { await client.del(`/apis/${slug}/environments/${name}`) },

    async listTeams() {
      const teams = await client.get<{ slug: string; name: string }[]>('/teams')
      return Promise.all(teams.map(async (t): Promise<Team> => {
        const members = await client.get<MemberDto[]>(`/teams/${t.slug}/members`)
        return { slug: t.slug, name: t.name, members: members.map((m) => ({ name: m.name || m.subject, subject: m.subject, role: m.role })) }
      }))
    },
    // Memberships are keyed by identity: the "name" typed in the dialog is the person's username (subject).
    async createTeam(slug, name) { await client.post('/teams', { slug, name }) },
    async listUsers(query = '') {
      const users = await client.get<UserDto[]>(`/users?limit=100${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ''}`)
      return users.map((u): Person => ({ subject: u.subject, name: u.name || u.email || u.subject, email: u.email }))
    },
    async addMember(team, name, role) { await client.put(`/teams/${team}/members/${encodeURIComponent(name)}`, { role }) },
    async removeMember(team, index) {
      const m = (await client.get<MemberDto[]>(`/teams/${team}/members`))[index]
      if (m) await client.del(`/teams/${team}/members/${encodeURIComponent(m.subject)}`)
    },

    async listDeps() {
      const slugs = (await allApiDtos()).map((a) => a.slug)
      const lists = await Promise.all(slugs.map((s) => client.get<DependencyDto[]>(`/apis/${s}/dependencies`)))
      return lists.flat().map((d): Dependency => ({ api: d.api_slug, target: d.depends_on_slug, note: d.note }))
    },
    async addDep(d) { await client.put(`/apis/${d.api}/dependencies/${d.target}`, { note: d.note }) },
    async removeDep(api, target) { await client.del(`/apis/${api}/dependencies/${target}`) },

    async tryOperation(i) {
      const r = await client.post<TryDto>(tryPath(i), tryBody(i))
      const binary = r.body_encoding === 'base64'
      return { status: r.status, ms: r.duration_ms, headers: r.headers, body: binary ? '' : r.body, binary, truncated: r.truncated, request: r.request }
    },
    async streamOperation(i, on, signal) {
      await client.stream(`${tryPath(i)}/stream`, tryBody(i), (event, d) => {
        if (event === 'start') on({ kind: 'start', status: Number(d.status), contentType: String((d.headers as Record<string, string>)?.['content-type'] ?? '') })
        else if (event === 'chunk') on({ kind: 'chunk', text: String(d.text ?? '') })
        else if (event === 'end') on({ kind: 'end', ms: Number(d.duration_ms), bytes: Number(d.bytes), truncated: Boolean(d.truncated) })
        else if (event === 'error') on({ kind: 'error', message: String(d.message ?? 'The stream failed.') })
      }, signal)
    },

    // Policies are versioned as code (lint-policies.yaml): the UI shows the ones in force.
    policiesReadOnly: true,
    async listPolicies() {
      const dto = await client.get<{ default: PolicyDto; organizations: Record<string, PolicyDto> }>('/lint-policies')
      const state = (p: PolicyDto): PolicyState => ({
        threshold: p.block_below === null ? '' : String(p.block_below),
        rules: Object.fromEntries(Object.entries(p.rules).map(([id, r]) => [id, { enabled: r.enabled ?? true, severity: r.severity ?? 'warning' }])),
      })
      return { default: state(dto.default), ...Object.fromEntries(Object.entries(dto.organizations).map(([k, v]) => [k, state(v)])) }
    },
    async savePolicy() { throw new Error('Policies are managed as code: edit lint-policies.yaml and redeploy.') },

    // Real calls recorded by the service, after the simulated ones made from this browser.
    async listAudit(): Promise<AuditEvent[]> {
      const simulated = await local.listAudit()
      try {
        return [...simulated, ...(await client.get<AuditDto[]>('/audit-events?limit=100')).map(toAuditEvent)]
      } catch {
        return simulated
      }
    },
  }
  return self
}
