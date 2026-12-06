import { describe, expect, it } from 'vitest'
import type { Api, OpDoc, Operation } from '../../domain/types'
import type { ExampleSet } from '../../data/repository'
import { applyExampleSet, exampleFromDraft } from './exampleSets'
import { freshDraft, type Hit } from './model'

const doc: OpDoc = {
  description: '', responses: [],
  params: [
    { name: 'id', loc: 'path', type: 'string', req: true, desc: '', example: 'abc' },
    { name: 'expand', loc: 'query', type: 'string', req: false, desc: '' },
    { name: 'X-Tenant', loc: 'header', type: 'string', req: false, desc: '' },
  ],
  body: { mediaType: 'application/json', mediaTypes: ['application/json'], required: true, example: { note: 'x' }, from: 'contract', fields: [] },
}
const o: Operation = { method: 'POST', path: '/orders/{id}', summary: '', stream: false, doc }
const a: Api = { slug: 'orders', name: 'Orders', desc: '', owner: 't', tags: [], status: 'published', auth: ['bearer'], repoUrl: '', versions: [], ops: [o] }
const h = { a, o, i: 0, v: { v: '1.0.0' } } as unknown as Hit
const set = (over: Partial<ExampleSet> = {}): ExampleSet => ({
  id: 's1', environment: 'dev', method: 'POST', path: '/orders/{id}', name: 'Existing order', description: '',
  path_params: { id: '42' }, query: { expand: 'items' }, headers: { 'x-tenant': 'acme', 'X-Debug': '1' }, body: { note: 'hi' },
  updated_by: 'Bob', updated_at: null, ...over,
})

describe('example data sets', () => {
  it('fill params, contract headers, extra headers and the JSON body', () => {
    const d = applyExampleSet(h, { ...freshDraft(o), headers: [{ name: 'X-Debug', value: 'old' }, { name: 'X-Keep', value: 'k' }] }, set())
    expect(d.vals).toMatchObject({ 'path:id': '42', 'query:expand': 'items', 'header:X-Tenant': 'acme' })
    expect(d.headers).toEqual([{ name: 'X-Keep', value: 'k' }, { name: 'X-Debug', value: '1' }])
    expect(d.fields).toEqual([{ name: 'note', type: 'text', value: 'hi' }])
    expect(JSON.parse(applyExampleSet(h, { ...freshDraft(o), kind: 'json' }, set()).vals.body!)).toEqual({ note: 'hi' })
  })
  it('a text body switches to raw, and a form keeps its kind', () => {
    expect(applyExampleSet(h, freshDraft(o), set({ body: 'a,b' }))).toMatchObject({ kind: 'raw', raw: 'a,b' })
    expect(applyExampleSet(h, { ...freshDraft(o), kind: 'form' }, set({ body: { q: 1 } })).form).toEqual([{ name: 'q', value: '1' }])
    expect(applyExampleSet(h, freshDraft(o), set({ body: null })).vals.body).toBeUndefined()
  })
  it('round-trips: what is saved from a filled draft is the set itself', () => {
    const d = applyExampleSet(h, freshDraft(o), set())
    expect(exampleFromDraft(h, d, 'dev')).toEqual({
      environment: 'dev', method: 'POST', path: '/orders/{id}',
      path_params: { id: '42' }, query: { expand: 'items' }, headers: { 'X-Debug': '1', 'X-Tenant': 'acme' }, body: { note: 'hi' },
    })
  })
  it('refuses drafts that cannot be sent', () => {
    expect(exampleFromDraft(h, { ...freshDraft(o), kind: 'json', vals: { body: '{' } }, 'dev')).toMatch(/isn’t valid/)
  })
})
