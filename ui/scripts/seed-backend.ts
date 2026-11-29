/**
 * Fills a running services/catalog with the demo data of the UI mock, using its real HTTP API.
 *
 *   MASON_API_URL=http://localhost:8000 node scripts/seed-backend.ts
 *
 * The service starts empty when it runs without a database, so this gives you something to browse.
 * Run it once per start: importing the same version twice is refused by the service.
 *
 * With sign-in on (`make seed` with AUTH=oidc) set MASON_TOKEN_URL to the realm's token endpoint: the script
 * signs in as MASON_SEED_USER (default `root`, the dev realm's platform admin) with the password grant, which
 * only the local dev realm allows, and adds `alice` and `bob` to every team so they see the drafts too.
 */
import { createSeed } from '../src/data/seed.ts'

const BASE = process.env.MASON_API_URL ?? 'http://localhost:8000'
const seed = createSeed()

const TOKEN_URL = process.env.MASON_TOKEN_URL

/** Dev realm only: the password grant gives a token for a demo user (their password equals their name). */
async function login(user: string, password = user): Promise<string> {
  const res = await fetch(TOKEN_URL!, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: 'mason-portal', grant_type: 'password', username: user, password, scope: 'openid profile email' }),
  })
  if (!res.ok) throw new Error(`sign-in as ${user} failed: ${res.status} ${await res.text()}`)
  return ((await res.json()) as { access_token: string }).access_token
}
const subjectOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).sub as string

let token: string | undefined

async function call(method: string, path: string, body?: unknown, ok: number[] = [200, 201, 204]) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  if (!ok.includes(res.status)) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`)
  return res
}

const camel = (method: string, path: string) =>
  method.toLowerCase() + path.split(/[/{}]+/).filter(Boolean).map((s) => s[0].toUpperCase() + s.slice(1)).join('')

function contract(a: (typeof seed.apis)[number], version: string) {
  const schemes = Object.fromEntries(a.auth.map((s) => [s, s === 'apiKey' ? { type: 'apiKey', in: 'header', name: 'X-Api-Key' } : { type: 'http', scheme: 'bearer' }]))
  const paths: Record<string, Record<string, unknown>> = {}
  for (const o of a.ops) {
    const params = (o.path.match(/\{(\w+)\}/g) ?? []).map((p) => ({ name: p.slice(1, -1), in: 'path', required: true, schema: { type: 'string' } }))
    const list = o.method === 'GET' && !params.length && !o.stream
    if (list) params.push({ name: 'limit', in: 'query', required: false, schema: { type: 'integer' } } as never)
    const ok = o.method === 'DELETE' ? '204' : o.method === 'POST' && !/capture|cancel|accept|send|match|evidence/.test(o.path) ? '201' : '200'
    ;(paths[o.path] ??= {})[o.method.toLowerCase()] = {
      ...(o.summary && { summary: o.summary }),
      operationId: camel(o.method, o.path),
      ...(params.length && { parameters: params }),
      ...(['POST', 'PUT', 'PATCH'].includes(o.method) && !/capture|cancel|accept|send|match/.test(o.path) && {
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { reference: { type: 'string' } } }, example: { reference: 'ref-1' } } } },
      }),
      responses: {
        [ok]: o.stream ? { description: 'Event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } : { description: 'OK' },
        default: { description: 'Error' },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: a.name, version, description: a.desc },
    tags: a.tags.map((name) => ({ name })),
    ...(a.auth.length && { security: a.auth.map((s) => ({ [s]: [] })) }),
    paths,
    components: { securitySchemes: schemes },
  }
}

const sunset = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10)
const owners = new Set<string>()
const pending: { slug: string; successor?: string; v: { v: string; status: string } }[] = []

async function main() {
  if (TOKEN_URL) {
    const seedUser = process.env.MASON_SEED_USER ?? 'root'
    token = await login(seedUser, process.env.MASON_SEED_PASSWORD ?? seedUser)
    console.log('signed in as', seedUser)
  }
  for (const t of seed.teams) await call('POST', '/teams', { slug: t.slug, name: t.name }, [201, 409])
  if (TOKEN_URL) {
    for (const user of ['alice', 'bob']) {
      const theirs = await login(user)
      // Any authenticated request registers the person; only then can they be added to a team.
      await fetch(BASE + '/me', { headers: { authorization: `Bearer ${theirs}` } })
      for (const t of seed.teams) await call('PUT', `/teams/${t.slug}/members/${subjectOf(theirs)}`, { role: 'member' })
      console.log('member', user, '->', seed.teams.map((t) => t.slug).join(', '))
    }
  }
  const apis = seed.apis
  for (const a of apis) {
    owners.add(a.owner)
    const oldestFirst = [...a.versions].reverse()
    for (const v of oldestFirst) {
      await call('POST', '/apis/import', { slug: a.slug, owner_team_id: a.owner, contract: contract(a, v.v) })
      if (v.status !== 'draft') await call('POST', `/apis/${a.slug}/versions/${v.v}/lifecycle`, { target: 'published' })
    }
    // Deprecated and retired versions are walked after every version of the API is published.
    const successor = a.versions.find((x) => x.status === 'published')?.v
    pending.push(...oldestFirst.filter((v) => v.status === 'deprecated' || v.status === 'retired').map((v) => ({ slug: a.slug, successor, v })))
    await call('PATCH', `/apis/${a.slug}`, { tags: a.tags })
    for (const target of ['published', 'deprecated', 'retired'] as const) {
      const order = ['draft', 'published', 'deprecated', 'retired']
      if (order.indexOf(target) > order.indexOf(a.status)) break
      await call('POST', `/apis/${a.slug}/lifecycle`, { target }, [200, 409, 422])
    }
    console.log('api   ', a.slug, `(${a.versions.length} versions, ${a.status})`)
  }
  for (const { slug, v, successor } of pending) {
    await call('POST', `/apis/${slug}/versions/${v.v}/lifecycle`, { target: 'deprecated', sunset, ...(successor && { successor }) })
    if (v.status === 'retired') await call('POST', `/apis/${slug}/versions/${v.v}/lifecycle`, { target: 'retired', force: true })
  }
  for (const e of seed.envs) {
    await call('PUT', `/environments/${e.name}`, { description: e.desc, console_rule: e.policy })
    console.log('global', e.name, e.policy)
  }
  for (const [scope, rows] of Object.entries(seed.vars))
    for (const r of rows) {
      const path = scope === '*' ? `/variables/${r.key}` : `/apis/${scope}/variables/${r.key}`
      await call('PUT', path, { is_secret: r.secret, values: r.vals })
      console.log('var   ', scope, r.key)
    }
  for (const [slug, list] of Object.entries(seed.bindings))
    for (const b of list) {
      await call('PUT', `/apis/${slug}/environments/${b.name}`, { base_url: b.url, credentials: b.creds }) // {{KEY}} stays
      console.log('env   ', slug, b.name, b.url)
    }
  for (const d of seed.deps) {
    await call('PUT', `/apis/${d.api}/dependencies/${d.target}`, { note: d.note })
    console.log('dep   ', d.api, '->', d.target)
  }
  console.log(`\nDone. ${apis.length} APIs, ${seed.teams.length} teams. Open the UI with: npm run dev:api`)
}

main().catch((e) => { console.error(e.message); process.exit(1) })
