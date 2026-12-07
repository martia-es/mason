import { varsFor } from '../../domain/envs'
import { canonicalJson } from '../../domain/textDiff'
import type { Api, AuditEvent, ContractChange, Binding, Deployment, Dependency, DiscussionAudience, DiscussionThread, Draft, DraftAnalysis, DraftDetail, GlobalEnv, Member, NotificationInbox, Person, Policy, PolicyState, RulePolicy, Team, VarRow, VarScope } from '../../domain/types'
import { createMemoryRepository, type ConsumerTestCase, type ExampleSet, type Repository, type TryInput, type Workflow, type WorkflowRun } from '../repository'
import { createSeed, type SeedState } from '../seed'
import type { Client } from './client'
import { toApi, toAuditEvent, type ApiDto, type AuditDto, type ContractDto, type DocsDto, type VersionDto } from './mappers'

interface Page<T> { items: T[]; total: number }
interface EnvDto { name: string; base_url: string; credentials: Record<string, string> }
interface GlobalEnvDto { name: string; description: string; console_rule: Policy; requires_published?: boolean; requires_deployed_in?: string | null; allows_example_sets?: boolean }
interface DraftDto { id: string; base_version: string; author: string; updated_at: string }
interface DraftDetailDto extends DraftDto {
  contract: unknown
  contract_sha256: string
  analysis: {
    errors: string[]; lint_score: number | null; lint_findings: DraftAnalysis['lint']; breaking: number; warnings: number
    changes: DraftAnalysis['changes']; suggested_version: string; modified?: boolean
  }
}
interface DeploymentDto { environment: string; version: string; by: string; at: string }
const toDraft = (d: DraftDto): Draft => ({ id: d.id, base: d.base_version, author: d.author, updatedAt: d.updated_at })
const toDraftDetail = (d: DraftDetailDto): DraftDetail => ({
  ...toDraft(d),
  contractSha256: d.contract_sha256,
  text: JSON.stringify(d.contract, null, 2),
  analysis: {
    errors: d.analysis.errors, lintScore: d.analysis.lint_score, lint: d.analysis.lint_findings, breaking: d.analysis.breaking,
    warnings: d.analysis.warnings, changes: d.analysis.changes, suggestedVersion: d.analysis.suggested_version, modified: d.analysis.modified ?? false,
  },
})
interface VarDto { key: string; is_secret: boolean; values: Record<string, string> }
interface PolicyDto { block_below: number | null; rules: Record<string, { enabled: boolean | null; severity: RulePolicy['severity'] | null }> }
interface TryDto {
  status: number; headers: Record<string, string>; body: string; body_encoding: 'text' | 'base64'; truncated: boolean; duration_ms: number
  request: { method: string; url: string; headers: Record<string, string> }
}
const tryBody = (i: TryInput) => ({
  environment: i.env, method: i.method, path: i.path, path_params: i.pathParams, query: i.query, headers: i.headers,
  ...(i.body !== undefined && { body: i.body }),
  ...(i.form && { form: i.form }),
  ...(i.multipart && { multipart: i.multipart }),
})
const tryPath = (i: TryInput) => `/apis/${i.slug}/versions/${i.version}/try`
interface UserDto { subject: string; email: string; name: string }
interface MemberDto { subject: string; role: Member['role']; name: string; email: string }
interface DependencyDto { api_slug: string; depends_on_slug: string; note: string }
interface DiscussionDto {
  id: string; api_slug: string; audience: DiscussionAudience; title: string; created_by: string
  created_by_name: string; created_at: string
  messages: { id: string; author: string; author_name: string; body: string; created_at: string }[]
}
interface NotificationDto {
  id: string; kind: 'discussion' | 'consumer_test'; api_slug: string; thread_id: string; audience: DiscussionAudience
  actor: string; title: string; body: string; created_at: string; read_at: string | null
}
interface NotificationListDto { items: NotificationDto[]; unread_count: number }
const toDiscussion = (d: DiscussionDto): DiscussionThread => ({
  id: d.id, apiSlug: d.api_slug, audience: d.audience, title: d.title, createdBy: d.created_by,
  createdByName: d.created_by_name, createdAt: d.created_at,
  messages: d.messages.map((m) => ({ id: m.id, author: m.author, authorName: m.author_name, body: m.body, createdAt: m.created_at })),
})

const envBody = (e: GlobalEnv) => ({
  description: e.desc, console_rule: e.policy,
  requires_published: e.requiresPublished ?? false, requires_deployed_in: e.requiresDeployedIn ?? null,
  allows_example_sets: e.allowsExampleSets ?? false,
})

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
  const docs = new Map<string, Promise<DocsDto | undefined>>()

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
    let doc: Promise<DocsDto | undefined> | undefined
    if (shown) {
      const key = `${dto.slug}@${shown.version}#${shown.contract_sha256}`
      // the docs are derived from the contract, so they follow its cache; failing to get them only costs detail
      if (!docs.has(key)) docs.set(key, client.get<DocsDto>(`/apis/${dto.slug}/versions/${shown.version}/docs`).catch(() => undefined))
      doc = docs.get(key)
    }
    return toApi(dto, versions, await contract, await doc)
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
    async advanceVersion(slug, v, target, meta, evidence) {
      if (target === 'published' && evidence) await client.put(`/apis/${slug}/versions/${v}/test-results`, evidence)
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
    async updateDraftVersion(slug, v, contract, expectedHash) {
      await client.put(`/apis/${slug}/versions/${encodeURIComponent(v)}/contract`, { contract_yaml: contract, expected_sha256: expectedHash })
    },
    async importVersion(i) {
      await client.post('/apis/import', { slug: i.slug, owner_team_id: i.owner, contract_yaml: i.contract })
      return loadOne(i.slug)
    },

    async listEnvs() {
      const list = await client.get<GlobalEnvDto[]>('/environments')
      return list.map((e): GlobalEnv => ({
        name: e.name, desc: e.description, policy: e.console_rule,
        requiresPublished: e.requires_published ?? false, ...(e.requires_deployed_in ? { requiresDeployedIn: e.requires_deployed_in } : {}),
        ...(e.allows_example_sets ? { allowsExampleSets: true } : {}),
      }))
    },
    async createEnv(env) { await client.put(`/environments/${env.name}`, envBody(env)) },
    async updateEnv(name, patch) {
      const cur = (await self.listEnvs()).find((e) => e.name === name)
      if (!cur) throw new Error(`No environment called “${name}”.`)
      const next = { ...cur, ...patch }
      await client.put(`/environments/${name}`, envBody(next)) // a PUT replaces the whole environment: keep its promotion rules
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
    async listDiscussions(slug, audience) {
      return (await client.get<DiscussionDto[]>(`/apis/${slug}/discussions?audience=${audience}`)).map(toDiscussion)
    },
    async createDiscussion(slug, audience, title, body) {
      return toDiscussion(await client.post<DiscussionDto>(`/apis/${slug}/discussions`, { audience, title, body }))
    },
    async replyDiscussion(slug, threadId, body) {
      return toDiscussion(await client.post<DiscussionDto>(`/apis/${slug}/discussions/${threadId}/messages`, { body }))
    },
    async listNotifications(): Promise<NotificationInbox> {
      const result = await client.get<NotificationListDto>('/notifications')
      return {
        unreadCount: result.unread_count,
        items: result.items.map((item) => ({
          id: item.id, kind: item.kind, apiSlug: item.api_slug, threadId: item.thread_id,
          audience: item.audience, actor: item.actor, title: item.title, body: item.body,
          createdAt: item.created_at, readAt: item.read_at,
        })),
      }
    },
    async markNotificationRead(id) { await client.post(`/notifications/${id}/read`) },
    async addDep(d) { await client.put(`/apis/${d.api}/dependencies/${d.target}`, { note: d.note }) },
    async removeDep(api, target) { await client.del(`/apis/${api}/dependencies/${target}`) },

    designer: {
      async generate(request) {
        const r = await client.post<{ contract: Record<string, unknown> }>('/designer/generate', request)
        return JSON.stringify(r.contract, null, 2)
      },
    },
    async versionContract(slug, v) {
      return canonicalJson((await client.get<{ contract: unknown }>(`/apis/${slug}/versions/${encodeURIComponent(v)}`)).contract)
    },
    async versionDiff(slug, from, to) {
      const q = new URLSearchParams({ from, to })
      const r = await client.get<{ breaking: number; warnings: number; changes: ContractChange[] }>(`/apis/${slug}/diff?${q}`)
      return { breaking: r.breaking, warnings: r.warnings, changes: r.changes }
    },
    drafts: {
      async list(slug) { return (await client.get<DraftDto[]>(`/apis/${slug}/drafts`)).map(toDraft) },
      async open(slug, base) { return toDraftDetail(await client.post<DraftDetailDto>(`/apis/${slug}/drafts`, { base_version: base })) },
      async get(slug, id) { return toDraftDetail(await client.get<DraftDetailDto>(`/apis/${slug}/drafts/${id}`)) },
      async save(slug, id, text) { return toDraftDetail(await client.put<DraftDetailDto>(`/apis/${slug}/drafts/${id}`, { contract_yaml: text })) },
      async discard(slug, id) { await client.del(`/apis/${slug}/drafts/${id}`) },
      async publish(slug, id, evidence) { await client.post(`/apis/${slug}/drafts/${id}/publish`, evidence ?? {}) },
    },
    exampleSets: {
      async list(slug) { return client.get<ExampleSet[]>(`/apis/${slug}/example-sets`) },
      async create(slug, input) { return client.post<ExampleSet>(`/apis/${slug}/example-sets`, input) },
      async update(slug, id, input) { return client.put<ExampleSet>(`/apis/${slug}/example-sets/${id}`, input) },
      async remove(slug, id) { await client.del(`/apis/${slug}/example-sets/${id}`) },
    },
    consumerTests: {
      async list(slug) { return client.get<ConsumerTestCase[]>(`/apis/${slug}/consumer-tests`) },
      async submit(slug, input) { return client.post<ConsumerTestCase>(`/apis/${slug}/consumer-tests`, input) },
      async approve(slug, id) { return client.post<ConsumerTestCase>(`/apis/${slug}/consumer-tests/${id}/approve`, {}) },
      async remove(slug, id) { await client.del(`/apis/${slug}/consumer-tests/${id}`) },
    },
    deployments: {
      async current(slug) {
        return (await client.get<DeploymentDto[]>(`/apis/${slug}/deployments`)).map((d): Deployment => ({ env: d.environment, version: d.version, by: d.by, at: d.at }))
      },
      async promote(slug, env, version) {
        const r = await client.post<{ changed: boolean; previous: string | null }>(`/apis/${slug}/environments/${env}/deployments`, { version })
        return { changed: r.changed, ...(r.previous ? { previous: r.previous } : {}) }
      },
    },
    workflows: {
      async list() { return client.get<Workflow[]>('/workflows') },
      async save(workflow) {
        const body = { name: workflow.name, description: workflow.description, steps: workflow.steps, ...(workflow.id ? {} : { owner_team_id: workflow.owner_team_id }) }
        return workflow.id ? client.put<Workflow>(`/workflows/${workflow.id}`, body) : client.post<Workflow>('/workflows', body)
      },
      async remove(id) { await client.del(`/workflows/${id}`) },
      async run(id, environment, inputs) { return client.post<WorkflowRun>(`/workflows/${id}/runs`, { environment, inputs }) },
      async getRun(id, runId) { return client.get<WorkflowRun>(`/workflows/${id}/runs/${runId}`) },
    },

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

    async listPolicies() {
      const dto = await client.get<{ default: PolicyDto; organizations: Record<string, PolicyDto> }>('/lint-policies')
      const state = (p: PolicyDto): PolicyState => ({
        threshold: p.block_below === null ? '' : String(p.block_below),
        rules: Object.fromEntries(Object.entries(p.rules).map(([id, r]) => [id, { enabled: r.enabled ?? true, severity: r.severity ?? 'warning' }])),
      })
      return { default: state(dto.default), ...Object.fromEntries(Object.entries(dto.organizations).map(([k, v]) => [k, state(v)])) }
    },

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
