import { describe, expect, it } from 'vitest'
import { createMemoryRepository } from './repository'

describe('memory repository', () => {
  it('creates a key in every environment, empty except where a value is given', async () => {
    const r = createMemoryRepository()
    await r.addVar('*', 'FEATURE', false, 'prod', 'on')
    const row = (await r.listVars())['*'].find((x) => x.key === 'FEATURE')!
    expect(row.vals).toEqual({ dev: '', staging: '', prod: 'on' })
  })

  it('backfills every existing key when an environment is created', async () => {
    const r = createMemoryRepository()
    await r.createEnv({ name: 'qa', desc: '', policy: 'open' })
    for (const rows of Object.values(await r.listVars())) for (const row of rows) expect(row.vals).toHaveProperty('qa', '')
  })

  it('refuses to delete an environment that an API still uses, and cleans values when it is free', async () => {
    const r = createMemoryRepository()
    await expect(r.deleteEnv('dev')).rejects.toThrow(/Still used/)
    await r.createEnv({ name: 'qa', desc: '', policy: 'open' })
    await r.deleteEnv('qa')
    for (const rows of Object.values(await r.listVars())) for (const row of rows) expect(row.vals).not.toHaveProperty('qa')
  })

  it('refuses a duplicate key and a duplicate environment', async () => {
    const r = createMemoryRepository()
    await expect(r.addVar('*', 'TENANT_ID', false)).rejects.toThrow(/already exists/)
    await expect(r.createEnv({ name: 'dev', desc: '', policy: 'open' })).rejects.toThrow(/already exists/)
  })

  it('keeps bindings in the platform order of environments', async () => {
    const r = createMemoryRepository()
    await r.saveBinding('stock', { name: 'prod', url: 'https://p', creds: {} })
    await r.saveBinding('stock', { name: 'dev', url: 'https://d', creds: {} })
    expect((await r.listBindings()).stock.map((b) => b.name)).toEqual(['dev', 'prod'])
  })

  it('advances a version through its lifecycle and records the sunset plan', async () => {
    const r = createMemoryRepository()
    const a = await r.advanceVersion('payments', '2.4.0', 'deprecated', { sunset: '2027-01-01', successor: '2.4.0' })
    const v = a.versions.find((x) => x.v === '2.4.0')!
    expect(v.status).toBe('deprecated')
    expect(v).toMatchObject({ sunset: '2027-01-01', successor: '2.4.0' })
  })

  it('rejects importing an existing version', async () => {
    const r = createMemoryRepository()
    const base = { slug: 'payments', owner: 'team-payments', name: 'Payments', desc: '', v: '2.4.0', auth: ['bearer'], ops: [], tags: [], fin: [], contract: '' }
    await expect(r.importVersion(base)).rejects.toThrow(/already exists/)
    const a = await r.importVersion({ ...base, v: '2.6.0' })
    expect(a.versions[0]).toMatchObject({ v: '2.6.0', status: 'draft' })
  })
})
