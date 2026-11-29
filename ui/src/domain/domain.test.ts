import { describe, expect, it } from 'vitest'
import { REF_OK, VAR_KEY, baseUrlOk, bindingStatus, resolveUrl, varsFor } from './envs'
import { SAMPLE, applyPolicy, parseSpec, slugify } from './openapi'
import { score, findings, NEXT } from './rules'
import { createSeed } from '../data/seed'
import { buildUrl, endpointHits } from '../features/console/model'

describe('variables and secrets', () => {
  const vars = [
    { key: 'HOST', secret: false, vals: { dev: 'api.dev.internal', prod: 'api.internal' } },
    { key: 'TOKEN', secret: true, vals: { dev: 'env://MASON_SECRET_X', prod: '' } },
  ]
  it('resolves {{KEY}} per environment', () => {
    expect(resolveUrl('https://{{HOST}}/v2', 'dev', vars)).toBe('https://api.dev.internal/v2')
    expect(resolveUrl('https://{{HOST}}/v2', 'prod', vars)).toBe('https://api.internal/v2')
  })
  it('masks secrets and keeps unknown or empty placeholders visible', () => {
    expect(resolveUrl('https://x/{{TOKEN}}', 'dev', vars)).toBe('https://x/•••')
    expect(resolveUrl('https://{{NOPE}}/', 'dev', vars)).toBe('https://{{NOPE}}/')
    expect(resolveUrl('https://{{HOST}}/', 'qa', vars)).toBe('https://{{HOST}}/')
  })
  it('lets an API variable override a shared one', () => {
    const merged = varsFor([{ key: 'A', secret: false, vals: { dev: 'shared' } }], [{ key: 'A', secret: false, vals: { dev: 'own' } }])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ from: 'api', vals: { dev: 'own' } })
  })
  it('only accepts references to MASON_SECRET_* as secrets', () => {
    expect(REF_OK.test('env://MASON_SECRET_PAYMENTS_DEV_TOKEN')).toBe(true)
    expect(REF_OK.test('env://HOME')).toBe(false)
    expect(REF_OK.test('sk_live_123')).toBe(false)
  })
  it('validates keys and base URLs (placeholders allowed)', () => {
    expect(VAR_KEY.test('TENANT_ID')).toBe(true)
    expect(VAR_KEY.test('tenant')).toBe(false)
    expect(baseUrlOk('https://{{HOST}}/payments/v2')).toBe(true)
    expect(baseUrlOk('https://user:pw@host/x')).toBe(false)
    expect(baseUrlOk('ftp://host')).toBe(false)
    expect(baseUrlOk('https://host/x?y=1')).toBe(false)
  })
  it('reports how ready an API is in an environment', () => {
    const a = createSeed().apis.find((x) => x.slug === 'orders')!
    expect(bindingStatus(a, undefined)).toEqual({ k: 'none' })
    expect(bindingStatus(a, { name: 'dev', url: 'x', creds: { bearer: 'r' } })).toEqual({ k: 'gap', miss: ['apiKey'] })
    expect(bindingStatus(a, { name: 'dev', url: 'x', creds: { bearer: 'r', apiKey: 'r' } })).toEqual({ k: 'ok' })
  })
})

describe('OpenAPI import', () => {
  it('reads the sample contract', () => {
    const sp = parseSpec(SAMPLE)
    expect(sp.errors).toEqual([])
    expect(sp.title).toBe('Shipping Labels')
    expect(sp.version).toBe('1.0.0')
    expect(sp.ops.map((o) => `${o.method} ${o.path}`)).toEqual(['GET /labels', 'POST /labels', 'GET /labels/{id}', 'DELETE /labels/{id}'])
    expect(sp.fs.map((f) => f[0])).toContain('operation-summary')
  })
  it('rejects anything that is not OpenAPI 3.1', () => {
    expect(parseSpec('openapi: 3.0.3\ninfo:\n  title: A\n  version: 1\npaths:\n  /a:\n    get:\n      summary: x').errors.map((e) => e[0])).toContain('openapi')
    expect(parseSpec('{ nope').errors[0][1]).toMatch(/Not valid JSON/)
  })
  it('applies the team policy to the score', () => {
    const sp = parseSpec(SAMPLE)
    const base = { threshold: '', rules: {} }
    const off = applyPolicy(sp, { threshold: '', rules: { 'operation-summary': { enabled: false, severity: 'warning' } } }, base)
    expect(off.fs.some(([r]) => r === 'operation-summary')).toBe(false)
    const strict = applyPolicy(sp, { threshold: '90', rules: { 'operation-summary': { enabled: true, severity: 'error' } } }, base)
    expect(strict.score).toBeLessThan(applyPolicy(sp, undefined, base).score)
    expect(strict.threshold).toBe('90')
  })
  it('slugifies titles', () => {
    expect(slugify('Shipping Labels')).toBe('shipping-labels')
    expect(slugify('  Café & Té! ')).toBe('cafe-te')
  })
})

describe('catalog model', () => {
  const { apis } = createSeed()
  it('scores a version from its findings', () => {
    const v = apis.find((a) => a.slug === 'payments')!.versions[1]
    expect(score(v)).toBe(85)
    expect(findings(apis[0], v)).toHaveLength(3)
  })
  it('only moves a lifecycle forward', () => {
    expect(NEXT.draft).toBe('published')
    expect(NEXT.retired).toBeNull()
  })
  it('lists endpoints of the latest published versions across the catalog', () => {
    const all = endpointHits(apis, undefined, null, '', '')
    expect(all.some((h) => h.a.slug === 'invoices')).toBe(false) // draft: not in the global search
    expect(all.some((h) => h.a.slug === 'payments')).toBe(true)
    expect(endpointHits(apis, 'invoices', null, '', '').length).toBeGreaterThan(0) // but visible inside its API
    expect(endpointHits(apis, undefined, null, 'refund', 'POST').every((h) => h.o.method === 'POST')).toBe(true)
  })
  it('fills path and query parameters into the URL', () => {
    const a = apis.find((x) => x.slug === 'payments')!
    const create = a.ops.find((o) => o.method === 'POST' && o.path === '/payments')!
    expect(buildUrl('https://h', a, create, {})).toBe('https://h/payments?dry_run=true')
    const get = a.ops.find((o) => o.path === '/payments/{id}' && o.method === 'GET')!
    expect(buildUrl('https://h', a, get, { 'path:id': 'abc' })).toBe('https://h/payments/abc')
  })
})

describe('import: environment defaults', () => {
  it('resolves a relative server against the fetched URL and skips templated ones', async () => {
    const { baseUrlOf, secretRef, parseSpec } = await import('./openapi')
    expect(baseUrlOf(['/api/v3'], 'https://petstore3.swagger.io/api/v3/openapi.json')).toBe('https://petstore3.swagger.io/api/v3')
    expect(baseUrlOf(['https://{host}/v1'])).toBeUndefined()
    expect(baseUrlOf(['/api/v3'])).toBeUndefined()
    expect(secretRef('petstore-3', 'dev', 'api_key')).toBe('env://MASON_SECRET_PETSTORE_3_DEV_API_KEY')
    const sp = parseSpec('openapi: 3.1.0\ninfo:\n  title: A\n  version: 1\nservers:\n  - url: https://a.io/v1\ncomponents:\n  securitySchemes:\n    bearer:\n      type: http\n    api_key:\n      type: apiKey\npaths: {}\n')
    expect(sp.servers).toEqual(['https://a.io/v1']); expect(sp.schemes).toEqual(['bearer', 'api_key'])
  })
})
