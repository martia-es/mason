import { describe, expect, it } from 'vitest'
import { ApiError, createClient, describeDetail } from './client'
import { ageOf, contractAuth, contractOps, toFindingRefs } from './mappers'
import { createHttpRepository } from './repository'

const NOW = Date.parse('2026-11-28T12:00:00Z')

describe('mappers', () => {
  it('reads operations and security schemes from a contract', () => {
    const c = {
      paths: {
        '/payments': { get: { summary: 'List' }, post: { responses: { '201': {} } } },
        '/events': { get: { summary: 'Stream', responses: { '200': { content: { 'text/event-stream': {} } } } } },
      },
      components: { securitySchemes: { bearer: {}, apiKey: {} } },
    }
    expect(contractOps(c)).toEqual([
      { method: 'GET', path: '/payments', summary: 'List', stream: false },
      { method: 'POST', path: '/payments', summary: '', stream: false },
      { method: 'GET', path: '/events', summary: 'Stream', stream: true },
    ])
    expect(contractAuth(c)).toEqual(['bearer', 'apiKey'])
    expect(contractOps({})).toEqual([])
  })

  it('words ages like the UI does', () => {
    const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString()
    expect([0, 2, 8, 21, 31, 95].map((d) => ageOf(ago(d), NOW))).toEqual(['now', '2 days ago', '1 week ago', '3 weeks ago', '1 month ago', '3 months ago'])
  })

  it('points findings at the operation they are about, keeping the server message', () => {
    const ops = [{ method: 'GET' as const, path: '/a', summary: '', stream: false }, { method: 'POST' as const, path: '/b', summary: '', stream: false }]
    expect(toFindingRefs([{ rule: 'security', severity: 'warning', location: 'POST /b', message: 'No security' }, { rule: 'x', severity: 'warning', location: 'nowhere', message: 'm' }], ops))
      .toEqual([['security', 1, 'No security'], ['x', 0, 'm']])
  })
})

describe('client', () => {
  it('turns every FastAPI error shape into one readable message', () => {
    expect(describeDetail('Successor does not exist')).toBe('Successor does not exist')
    expect(describeDetail({ errors: ['a', 'b'] })).toBe('a; b')
    expect(describeDetail([{ loc: ['body', 'slug'], msg: 'String should match pattern' }])).toBe('slug String should match pattern')
  })

  it('throws ApiError with the status, and a friendly message when the service is down', async () => {
    const ok = createClient('/api', async () => new Response(JSON.stringify({ detail: 'nope' }), { status: 409 }))
    await expect(ok.get('/x')).rejects.toMatchObject({ status: 409, message: 'nope' })
    const down = createClient('/api', async () => { throw new TypeError('fetch failed') })
    const e: unknown = await down.get('/x').catch((err: unknown) => err)
    expect(e).toBeInstanceOf(ApiError)
    expect((e as ApiError).message).toMatch(/Can’t reach the catalog service/)
  })
})

/** A tiny stand-in for services/catalog: just the routes the repository touches. */
function fakeService() {
  const calls: { method: string; path: string; body?: any }[] = []
  const envs: Record<string, { name: string; base_url: string; credentials: Record<string, string> }[]> = { payments: [] }
  const api = { slug: 'payments', name: 'Payments', owner_team_id: 'team-payments', description: 'd', lifecycle: 'published', tags: ['finance'], repo_url: null }
  const versions = [
    { version: '2.4.0', lifecycle: 'published', contract_sha256: 'h2', lint_score: 95, created_at: '2026-11-20T00:00:00Z', sunset: null, successor: null, lint_findings: [{ rule: 'security', severity: 'warning', location: 'GET /payments', message: 'No security' }] },
    { version: '2.3.0', lifecycle: 'deprecated', contract_sha256: 'h1', lint_score: 100, created_at: '2026-10-01T00:00:00Z', sunset: '2027-01-01', successor: '2.4.0', lint_findings: [] },
  ]
  const globals: { name: string; description: string; console_rule: string }[] = []
  const drafts: unknown[] = []
  const consumerCases: any[] = []
  const deployed: { environment: string; version: string; by: string; at: string }[] = []
  const vars: Record<string, { key: string; is_secret: boolean; values: Record<string, string> }[]> = { '*': [], payments: [] }
  const contract = { paths: { '/payments': { get: { summary: 'List' } } }, components: { securitySchemes: { bearer: {} } } }
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

  const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace(/^\/api/, '')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (path === '/designer/generate') return json({ contract: { openapi: '3.1.0', info: { title: body.resource } } })
    if (path.startsWith('/apis?')) return json({ items: [api], total: 1, limit: 100, offset: 0 })
    if (path === '/apis/payments') return json(api)
    if (path === '/apis/payments/consumer-tests') {
      if (method === 'GET') return json(consumerCases)
      if (method === 'POST') {
        const row = { ...body, id: 'case-1', submitted_by: 'consumer', request: { path_params: body.path_params, query: body.query, body: body.body }, approved: false, created_at: '2026-12-01T00:00:00Z' }
        consumerCases.push(row); return json(row, 201)
      }
    }
    const consumerCase = path.match(/^\/apis\/payments\/consumer-tests\/([^/]+)(?:\/(approve))?$/)
    if (consumerCase) {
      const row = consumerCases.find((c) => c.id === consumerCase[1])
      if (!row) return json({ detail: 'not found' }, 404)
      if (method === 'POST' && consumerCase[2]) { row.approved = true; return json(row) }
      if (method === 'DELETE') { consumerCases.splice(consumerCases.indexOf(row), 1); return new Response(null, { status: 204 }) }
    }
    if (path === '/apis/payments/versions') return json(versions)
    if (path === '/apis/payments/versions/2.4.0') return json({ ...versions[0], contract })
    if (/^\/apis\/payments\/versions\/[^/]+\/test-results$/.test(path) && method === 'PUT') return json({ version: '2.5.0', lifecycle: 'draft' })
    if (/^\/apis\/payments\/versions\/[^/]+\/lifecycle$/.test(path) && method === 'POST') return json({ version: '2.5.0', lifecycle: body.target })
    if (path === '/apis/payments/versions/2.4.0/docs')
      return json({ operations: [{ method: 'GET', path: '/payments', description: 'Lists **payments**.', parameters: [{ name: 'limit', location: 'query', required: false, description: '', type: 'integer', example: 10 }], request_body: null, responses: [{ status: '200', description: 'OK', media_type: 'application/json', example: [], example_source: 'generated', fields: [] }] }] })
    const env = path.match(/^\/apis\/payments\/environments(?:\/(\w+))?$/)
    if (env) {
      if (method === 'GET') return json(envs.payments)
      if (method === 'PUT') { envs.payments = [...envs.payments.filter((e) => e.name !== env[1]), { name: env[1], base_url: body.base_url, credentials: body.credentials }]; return json(envs.payments.at(-1)) }
      if (method === 'DELETE') { envs.payments = envs.payments.filter((e) => e.name !== env[1]); return new Response(null, { status: 204 }) }
    }
    const genv = path.match(/^\/environments(?:\/([\w-]+))?$/)
    if (genv) {
      if (method === 'GET') return json(globals)
      if (method === 'PUT') { const i = globals.findIndex((g) => g.name === genv[1]); const row = { name: genv[1], ...body }; if (i < 0) globals.push(row); else globals[i] = row; return json(row) }
      if (method === 'DELETE') {
        if (Object.values(envs).flat().some((e) => e.name === genv[1])) return json({ detail: `Environment '${genv[1]}' is linked to 1 API(s)` }, 409)
        globals.splice(globals.findIndex((g) => g.name === genv[1]), 1); return new Response(null, { status: 204 })
      }
    }
    const vr = path.match(/^(?:\/apis\/(\w+))?\/variables(?:\/(\w+))?$/)
    if (vr) {
      const scope = vr[1] ?? '*'
      const list = (vars[scope] ??= [])
      const fill = (v: { key: string; is_secret: boolean; values: Record<string, string> }) => ({ ...v, values: Object.fromEntries(globals.map((g) => [g.name, v.values[g.name] ?? ''])) })
      if (method === 'GET') return json(list.map(fill))
      if (method === 'PUT') { const row = { key: vr[2], ...body }; vars[scope] = [...list.filter((v) => v.key !== vr[2]), row]; return json(fill(row)) }
      if (method === 'DELETE') { vars[scope] = list.filter((v) => v.key !== vr[2]); return new Response(null, { status: 204 }) }
    }
    const draftRoute = path.match(/^\/apis\/payments\/drafts(?:\/(\w+))?(\/publish)?$/)
    if (draftRoute) {
      const analysis = (breaking: number) => ({
        errors: [], lint_score: 90, lint_findings: [], breaking, warnings: 0, suggested_version: breaking ? '3.0.0' : '2.4.1', modified: breaking > 0,
        changes: breaking ? [{ rule: 'response-prop-removed', severity: 'breaking', location: 'GET /payments', message: "property 'id' removed" }] : [],
      })
      const base = { id: 'd1', base_version: '2.4.0', author: 'me', updated_at: '2026-11-29T10:00:00Z' }
      const contract = { openapi: '3.1.0', info: { version: '2.4.0' } }
      if (method === 'POST' && !draftRoute[1]) { drafts.push(base); return json({ ...base, contract, analysis: analysis(0) }, 201) }
      if (method === 'GET' && !draftRoute[1]) return json(drafts)
      if (method === 'GET') return json({ ...base, contract, analysis: analysis(0) })
      if (method === 'PUT') return json({ ...base, contract: { ...contract, info: { version: '3.0.0' } }, analysis: analysis(1) })
      if (draftRoute[2]) { drafts.splice(0); return json(api, 201) }
      if (method === 'DELETE') { drafts.splice(0); return new Response(null, { status: 204 }) }
    }
    const promote = path.match(/^\/apis\/payments\/environments\/(\w+)\/deployments$/)
    if (promote && method === 'POST') {
      if (promote[1] === 'prod') return json({ detail: "2.4.0 must be deployed in 'staging' before 'prod'" }, 409)
      const changed = !deployed.some((d) => d.environment === promote[1] && d.version === body.version)
      if (changed) deployed.push({ environment: promote[1], version: body.version, by: 'me', at: '2026-11-29T10:00:00Z' })
      return json({ environment: promote[1], version: body.version, by: 'me', at: '2026-11-29T10:00:00Z', changed, previous: null }, changed ? 201 : 200)
    }
    if (path === '/apis/payments/deployments') return json(deployed)
    if (path.startsWith('/users')) {
      const q = new URL('http://x' + path).searchParams.get('q')?.toLowerCase() ?? ''
      const all = [{ subject: 'uuid-1', email: 'alice@example.com', name: 'Alice Dev' }, { subject: 'uuid-2', email: 'bob@example.com', name: '' }]
      return json(all.filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q)))
    }
    if (path === '/lint-policies') return json({ default: { block_below: null, rules: {} }, organizations: { 'team-payments': { block_below: 85, rules: { 'operation-id': { enabled: true, severity: 'error' }, 'request-example': { enabled: false, severity: null } } } } })
    if (path === '/apis/payments/versions/2.4.0/try') {
      if (body.environment === 'prod') return json({ detail: "Environment 'prod' is read-only: only GET and HEAD are allowed" }, 403)
      return json({ status: 200, headers: { 'content-type': 'application/json' }, body: '{"ok":true}', body_encoding: 'text', truncated: false, duration_ms: 12, request: { method: 'GET', url: 'https://x/payments', headers: { Authorization: '***' } } })
    }
    if (path === '/apis/payments/versions/2.4.0/try/stream') {
      const frames = ['event: start\ndata: {"status":200,"headers":{"content-type":"text/event-stream"},"request":{}}\n\n', 'event: chunk\ndata: {"text":"da', 'ta: tick 0\\n\\n"}\n\nevent: end\ndata: {"truncated":false,"reason":null,"duration_ms":5,"bytes":14}\n\n']
      const enc = new TextEncoder()
      return new Response(new ReadableStream({ start(c) { frames.forEach((f) => c.enqueue(enc.encode(f))); c.close() } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    }
    if (path === '/contracts/fetch') return json({ source_url: 'https://x.io/openapi.json', contract: { openapi: '3.1.0', info: { title: 'T', version: '1.0.0' } } })
    if (method === 'PATCH' || method === 'POST') return json(api)
    return json({ detail: `unhandled ${method} ${path}` }, 404)
  }
  return { calls, fetcher: fetcher as typeof fetch, envs, globals }
}

describe('http repository', () => {
  const make = () => {
    const svc = fakeService()
    // `undefined` storage: nothing is persisted between tests.
    return { svc, repo: createHttpRepository(createClient('/api', svc.fetcher), undefined) }
  }

  it('lists the people to pick from, searchable, falling back to the email when there is no name', async () => {
    const { repo, svc } = make()
    expect(await repo.listUsers()).toEqual([
      { subject: 'uuid-1', name: 'Alice Dev', email: 'alice@example.com' },
      { subject: 'uuid-2', name: 'bob@example.com', email: 'bob@example.com' },
    ])
    expect((await repo.listUsers(' BOB ')).map((p) => p.subject)).toEqual(['uuid-2'])
    expect(svc.calls.some((c) => c.path === '/users?limit=100&q=BOB')).toBe(true)
  })

  it('assembles the UI model from several endpoints', async () => {
    const { repo } = make()
    const [a] = await repo.listApis()
    expect(a).toMatchObject({ slug: 'payments', owner: 'team-payments', status: 'published', auth: ['bearer'], repoUrl: '' })
    expect(a.ops).toMatchObject([{ method: 'GET', path: '/payments', summary: 'List', stream: false }])
    expect(a.versions.map((v) => v.v)).toEqual(['2.4.0', '2.3.0']) // newest first
    expect(a.versions[0].fin).toEqual([['security', 0, 'No security']])
    expect(a.versions[1]).toMatchObject({ status: 'deprecated', sunset: '2027-01-01', successor: '2.4.0' })
  })

  it('downloads each immutable contract once', async () => {
    const { repo, svc } = make()
    await repo.listApis(); await repo.listApis()
    expect(svc.calls.filter((c) => c.path === '/apis/payments/versions/2.4.0')).toHaveLength(1)
  })

  it('maps edits to the service fields and clears the repository with null', async () => {
    const { repo, svc } = make()
    await repo.updateApi('payments', { name: 'P', desc: 'x', repoUrl: '' })
    expect(svc.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ name: 'P', description: 'x', repo_url: null })
  })

  it('sends the deprecation plan only when there is one', async () => {
    const { repo, svc } = make()
    await repo.advanceVersion('payments', '2.4.0', 'deprecated', { sunset: '2027-06-30', successor: '' })
    expect(svc.calls.find((c) => c.path.endsWith('/lifecycle'))!.body).toEqual({ target: 'deprecated', sunset: '2027-06-30' })
  })

  it('sends the original contract text on import', async () => {
    const { repo, svc } = make()
    await repo.importVersion({ slug: 'payments', owner: 'team-payments', name: 'P', desc: '', v: '2.5.0', auth: [], ops: [], tags: [], fin: [], contract: 'openapi: 3.1.0' })
    expect(svc.calls.find((c) => c.path === '/apis/import')!.body).toEqual({ slug: 'payments', owner_team_id: 'team-payments', contract_yaml: 'openapi: 3.1.0' })
  })

  it('fetches a contract from a URL as text, reporting where it was found', async () => {
    const { repo, svc } = make()
    const r = await repo.fetchContract('https://x.io/docs')
    expect(svc.calls.find((c) => c.path === '/contracts/fetch')!.body).toEqual({ url: 'https://x.io/docs' })
    expect(r.sourceUrl).toBe('https://x.io/openapi.json')
    expect(JSON.parse(r.text)).toMatchObject({ openapi: '3.1.0', info: { title: 'T' } })
  })

  it('keeps {{variables}} in the base URL: the service fills them on every request', async () => {
    const { repo, svc } = make()
    await repo.createEnv({ name: 'dev', desc: '', policy: 'open' })
    await repo.addVar('payments', 'HOST', false, 'dev', 'api.dev.internal')
    await repo.saveBinding('payments', { name: 'dev', url: 'https://{{HOST}}/v2', creds: { bearer: 'env://MASON_SECRET_X' } })
    expect(svc.envs.payments[0]).toMatchObject({ name: 'dev', base_url: 'https://{{HOST}}/v2' })
    expect((await repo.listBindings()).payments[0].url).toBe('https://{{HOST}}/v2')
  })

  it('refuses to save a URL whose variable has no value in that environment', async () => {
    const { repo } = make()
    await repo.createEnv({ name: 'dev', desc: '', policy: 'open' })
    await repo.addVar('payments', 'HOST', false)
    await expect(repo.saveBinding('payments', { name: 'dev', url: 'https://{{HOST}}/v2', creds: {} })).rejects.toThrow(/Give {{HOST}} a value in dev/)
    await repo.setVar('payments', 'HOST', 'dev', 'h.internal')
    await expect(repo.saveBinding('payments', { name: 'dev', url: 'https://{{HOST}}/v2', creds: {} })).resolves.toBeUndefined()
  })

  it('stores global environments and their console rule in the service', async () => {
    const { repo, svc } = make()
    await repo.createEnv({ name: 'prod', desc: 'Live', policy: 'readonly' })
    await repo.updateEnv('prod', { policy: 'confirm' })
    expect(svc.globals).toEqual([{ name: 'prod', description: 'Live', console_rule: 'confirm', requires_published: false, requires_deployed_in: null, allows_example_sets: false }])
    expect(await repo.listEnvs()).toEqual([{ name: 'prod', desc: 'Live', policy: 'confirm', requiresPublished: false }])
  })

  it('keeps an environment’s promotion rules when something else about it is edited', async () => {
    const { repo, svc } = make()
    svc.globals.push({ name: 'prod', description: '', console_rule: 'open', requires_published: true, requires_deployed_in: 'staging' } as never)
    await repo.updateEnv('prod', { policy: 'readonly' }) // the service replaces the whole environment on PUT
    expect(svc.globals[0]).toMatchObject({ console_rule: 'readonly', requires_published: true, requires_deployed_in: 'staging' })
    expect(await repo.listEnvs()).toEqual([{ name: 'prod', desc: '', policy: 'readonly', requiresPublished: true, requiresDeployedIn: 'staging' }])
    await repo.updateEnv('prod', { requiresDeployedIn: undefined })
    expect(svc.globals[0]).toMatchObject({ requires_deployed_in: null })
    await repo.updateEnv('prod', { allowsExampleSets: true })
    expect(svc.globals[0]).toMatchObject({ allows_example_sets: true, requires_published: true })
    expect((await repo.listEnvs())[0]).toMatchObject({ allowsExampleSets: true })
  })

  it('evolves a contract through drafts and records deployments', async () => {
    const { repo, svc } = make()
    const d = await repo.drafts!.open('payments', '2.4.0')
    expect(d).toMatchObject({ id: 'd1', base: '2.4.0', author: 'me' })
    expect(JSON.parse(d.text)).toEqual({ openapi: '3.1.0', info: { version: '2.4.0' } })
    expect(d.analysis).toMatchObject({ errors: [], lintScore: 90, suggestedVersion: '2.4.1', changes: [] })
    const saved = await repo.drafts!.save('payments', 'd1', 'openapi: 3.1.0\ninfo:\n  version: 3.0.0\n')
    expect(svc.calls.at(-1)).toMatchObject({ method: 'PUT', path: '/apis/payments/drafts/d1', body: { contract_yaml: 'openapi: 3.1.0\ninfo:\n  version: 3.0.0\n' } })
    expect(saved.analysis).toMatchObject({ breaking: 1, suggestedVersion: '3.0.0', changes: [{ rule: 'response-prop-removed', severity: 'breaking' }] })
    expect((await repo.drafts!.list('payments')).map((x) => x.id)).toEqual(['d1'])
    await repo.drafts!.publish('payments', 'd1')
    expect(await repo.drafts!.list('payments')).toEqual([])

    expect(await repo.deployments!.promote('payments', 'dev', '2.4.0')).toEqual({ changed: true })
    expect(await repo.deployments!.promote('payments', 'dev', '2.4.0')).toEqual({ changed: false })
    await expect(repo.deployments!.promote('payments', 'prod', '2.4.0')).rejects.toThrow(/must be deployed in 'staging'/)
    expect(await repo.deployments!.current('payments')).toEqual([{ env: 'dev', version: '2.4.0', by: 'me', at: '2026-11-29T10:00:00Z' }])
  })

  it('keeps variables per scope in the service: global under * and each API under its slug', async () => {
    const { repo, svc } = make()
    await repo.createEnv({ name: 'dev', desc: '', policy: 'open' })
    await repo.addVar('*', 'REGION', false, 'dev', 'eu')
    await repo.addVar('payments', 'TOKEN', true, 'dev', 'env://MASON_SECRET_T')
    expect(svc.calls.find((c) => c.path === '/apis/payments/variables/TOKEN')!.body).toEqual({ is_secret: true, values: { dev: 'env://MASON_SECRET_T' } })
    const all = await repo.listVars()
    expect(all['*']).toEqual([{ key: 'REGION', secret: false, vals: { dev: 'eu' } }])
    expect(all.payments).toEqual([{ key: 'TOKEN', secret: true, vals: { dev: 'env://MASON_SECRET_T' } }])
    await repo.removeVar('*', 'REGION')
    expect((await repo.listVars())['*']).toEqual([])
  })

  it('lets the service refuse to delete an environment an API still uses', async () => {
    const { repo, svc } = make()
    await repo.createEnv({ name: 'sandbox', desc: '', policy: 'open' })
    svc.envs.payments = [{ name: 'sandbox', base_url: 'https://s.internal', credentials: {} }]
    await expect(repo.deleteEnv('sandbox')).rejects.toThrow(/linked to 1 API/)
    await repo.removeBinding('payments', 'sandbox')
    await expect(repo.deleteEnv('sandbox')).resolves.toBeUndefined()
  })

  const input = { slug: 'payments', version: '2.4.0', env: 'dev', method: 'GET', path: '/payments', pathParams: {}, query: {}, headers: {} }

  it('sends a request through the proxy and returns the masked result', async () => {
    const { repo, svc } = make()
    const r = await repo.tryOperation!({ ...input, query: { limit: '5' }, body: { a: 1 } })
    expect(svc.calls.find((c) => c.path.endsWith('/try'))!.body).toEqual({ environment: 'dev', method: 'GET', path: '/payments', path_params: {}, query: { limit: '5' }, headers: {}, body: { a: 1 } })
    expect(r).toMatchObject({ status: 200, ms: 12, body: '{"ok":true}', binary: false, request: { headers: { Authorization: '***' } } })
  })

  it('forwards form and multipart bodies as the proxy expects them', async () => {
    const { repo, svc } = make()
    await repo.tryOperation!({ ...input, method: 'POST', form: { q: 'a b', tag: ['x', 'y'] } })
    const multipart = [{ name: 't', value: 'v' }, { name: 'f', content_base64: 'aGk=', filename: 'a.txt' }]
    await repo.tryOperation!({ ...input, method: 'POST', multipart })
    const sent = svc.calls.filter((c) => c.path.endsWith('/try')).map((c) => c.body)
    expect(sent[0]).toMatchObject({ form: { q: 'a b', tag: ['x', 'y'] } })
    expect(sent[0]).not.toHaveProperty('body')
    expect(sent[1]).toMatchObject({ multipart })
  })

  it('puts what the contract documents on each operation', async () => {
    const { repo } = make()
    const [a] = await repo.listApis()
    expect(a.ops[0].doc).toMatchObject({ description: 'Lists **payments**.', params: [{ name: 'limit', loc: 'query', example: 10 }], responses: [{ status: '200' }] })
  })

  it('surfaces the proxy refusal, such as a read-only environment', async () => {
    const { repo } = make()
    await expect(repo.tryOperation!({ ...input, env: 'prod', method: 'POST' })).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/read-only/) })
  })

  it('reads Mason events from a streamed response, even when frames split mid-event', async () => {
    const { repo } = make()
    const seen: unknown[] = []
    await repo.streamOperation!(input, (e) => seen.push(e), new AbortController().signal)
    expect(seen).toEqual([
      { kind: 'start', status: 200, contentType: 'text/event-stream' },
      { kind: 'chunk', text: 'data: tick 0\n\n' },
      { kind: 'end', ms: 5, bytes: 14, truncated: false },
    ])
  })

  it('asks the service to generate a contract from a pattern', async () => {
    const { svc, repo } = make()
    const text = await repo.designer!.generate({ pattern: 'crud', resource: 'Label' })
    expect(JSON.parse(text).info.title).toBe('Label')
    expect(svc.calls.at(-1)).toMatchObject({ method: 'POST', path: '/designer/generate', body: { pattern: 'crud' } })
  })

  it('reads the lint policies in force', async () => {
    const { repo } = make()
    expect(await repo.listPolicies()).toEqual({
      default: { threshold: '', rules: {} },
      'team-payments': { threshold: '85', rules: { 'operation-id': { enabled: true, severity: 'error' }, 'request-example': { enabled: false, severity: 'warning' } } },
    })
  })

  it('submits, lists and approves consumer test cases', async () => {
    const { svc, repo } = make()
    const input = { method: 'GET', path: '/payments', path_params: {}, query: {}, body: null, expected_status: 200, expected_body: [] }
    const submitted = await repo.consumerTests!.submit('payments', input)
    expect(submitted).toMatchObject({ id: 'case-1', approved: false, expected_status: 200 })
    expect(await repo.consumerTests!.list('payments')).toHaveLength(1)
    await repo.consumerTests!.approve('payments', submitted.id)
    expect((await repo.consumerTests!.list('payments'))[0]!.approved).toBe(true)
    expect(svc.calls.map((c) => [c.method, c.path])).toContainEqual(['POST', '/apis/payments/consumer-tests/case-1/approve'])
  })

  it('posts the CI report before publishing a version', async () => {
    const { svc, repo } = make()
    await repo.advanceVersion('payments', '2.5.0', 'published', undefined, {
      contract_sha256: 'a'.repeat(64), covered_operations: ['GET /payments'], owner_tests_total: 1, owner_tests_passed: 1,
    })
    expect(svc.calls.map((c) => [c.method, c.path])).toContainEqual(['PUT', '/apis/payments/versions/2.5.0/test-results'])
    expect(svc.calls.map((c) => [c.method, c.path])).toContainEqual(['POST', '/apis/payments/versions/2.5.0/lifecycle'])
    const reportIndex = svc.calls.findIndex((c) => c.path === '/apis/payments/versions/2.5.0/test-results')
    const lifecycleIndex = svc.calls.findIndex((c) => c.path === '/apis/payments/versions/2.5.0/lifecycle')
    expect(reportIndex).toBeLessThan(lifecycleIndex)
  })
})

describe('sign-in aware client', () => {
  const resp = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status })

  it('sends the bearer token', async () => {
    let seen = ''
    const c = createClient('/api', async (_u, init) => { seen = (init?.headers as Record<string, string>).Authorization; return resp(200, {}) }, () => 'tok')
    await c.get('/x')
    expect(seen).toBe('Bearer tok')
  })

  it('on a 401 refreshes once and retries with the new token', async () => {
    let token = 'old'
    const used: string[] = []
    const c = createClient('/api', async (_u, init) => {
      const t = (init?.headers as Record<string, string>).Authorization
      used.push(t)
      return t === 'Bearer new' ? resp(200, { ok: true }) : resp(401, { detail: 'expired' })
    }, () => token, async () => { token = 'new'; return true })
    await expect(c.get('/x')).resolves.toEqual({ ok: true })
    expect(used).toEqual(['Bearer old', 'Bearer new'])
  })

  it('does not loop when the refresh fails or the retry is rejected again', async () => {
    let calls = 0
    const c = createClient('/api', async () => { calls++; return resp(401, { detail: 'nope' }) }, () => 't', async () => true)
    await expect(c.get('/x')).rejects.toMatchObject({ status: 401 })
    expect(calls).toBe(2)
    calls = 0
    const d = createClient('/api', async () => { calls++; return resp(401, { detail: 'nope' }) }, () => 't', async () => false)
    await expect(d.get('/x')).rejects.toMatchObject({ status: 401 })
    expect(calls).toBe(1)
  })

  it('explains a 403 without detail', async () => {
    const c = createClient('/api', async () => new Response('', { status: 403, statusText: 'Forbidden' }))
    await expect(c.get('/x')).rejects.toMatchObject({ status: 403, message: 'You don’t have permission to do this.' })
  })
})
