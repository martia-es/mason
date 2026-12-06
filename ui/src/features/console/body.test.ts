import { describe, expect, it } from 'vitest'
import { codeSample, curlOf, kindOf, paramsOf } from '../../domain/samples'
import type { Api, OpDoc, Operation } from '../../domain/types'
import { withDocs, type DocsDto } from '../../data/http/mappers'
import { bodyInput, bodySpec, buildUrl, cookieHeader, cookieParams, freshDraft, rowsFromExample, type Draft, type FilePart } from './model'
import { encodeFields, fieldsFrom, preview, type Field } from './fields'

const doc = (over: Partial<OpDoc> = {}): OpDoc => ({ description: '', params: [], responses: [], ...over })
const op = (d?: OpDoc, method: Operation['method'] = 'POST', path = '/items/{id}'): Operation => ({ method, path, summary: 's', stream: false, ...(d && { doc: d }) })
const api = (o: Operation): Api => ({ slug: 'items', name: 'Items', desc: '', owner: 't', tags: [], status: 'published', auth: ['bearer'], repoUrl: '', versions: [], ops: [o] })
const body = (mediaType: string, example: unknown, fields: OpDoc['body'] extends infer B ? (B extends { fields: infer F } ? F : never) : never = []) =>
  ({ mediaType, mediaTypes: [mediaType], required: true, example, from: 'contract' as const, fields })

describe('body types follow the contract', () => {
  it('maps media types to console body kinds', () => {
    expect(['application/json', 'application/problem+json', undefined, 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/csv'].map(kindOf))
      .toEqual(['json', 'json', 'json', 'form', 'multipart', 'raw'])
  })
  it('starts a draft in the kind the contract declares', () => {
    expect(freshDraft(op(doc({ body: body('application/x-www-form-urlencoded', {}) }))).kind).toBe('fields')
    expect(freshDraft(op()).kind).toBe('fields')
    expect(freshDraft(op(doc({ body: body('application/json', [1, 2]) }))).kind).toBe('json')
    expect(freshDraft(op(doc({ body: body('text/csv', 'a,b') }))).kind).toBe('raw')
  })
  it('an operation without a requestBody has no body even when the method usually has one', () => {
    const o = op(doc())
    expect(bodyInput(api(o), o, freshDraft(o))).toEqual({})
    expect(bodySpec(api(o), o, freshDraft(o))).toBeNull()
  })
})

describe('parameters come from the contract', () => {
  const o = op(doc({ params: [
    { name: 'id', loc: 'path', type: 'string', req: true, desc: 'The id', example: 'abc' },
    { name: 'limit', loc: 'query', type: 'integer', req: false, desc: '', example: 25 },
    { name: 'X-Trace', loc: 'header', type: 'string', req: false, desc: '' },
    { name: 'session', loc: 'cookie', type: 'string', req: false, desc: '', example: 'example' },
  ] }), 'GET')
  it('lists cookie parameters and prepares them for the proxy', () => {
    expect(paramsOf(api(o), o).map((p) => p.name)).toEqual(['id', 'limit', 'X-Trace', 'session'])
    expect(cookieParams(api(o), o, {})).toEqual({ session: 'example' })
    expect(cookieParams(api(o), o, { 'cookie:session': 'abc' })).toEqual({ session: 'abc' })
    expect(cookieHeader({ session: 'abc', locale: 'es' })).toBe('session=abc; locale=es')
    expect(buildUrl('http://x', api(o), o, {})).toBe('http://x/items/abc?limit=25')
    expect(buildUrl('http://x', api(o), o, { 'path:id': '7', 'query:limit': '' })).toBe('http://x/items/7')
  })
})

describe('what the console sends', () => {
  const fields = [{ path: 'file', type: 'string (binary)', required: true, description: '', constraints: [] }]
  const base: Draft = { vals: {}, kind: 'json', tab: '' }

  it('JSON: parses the text and keeps {{KEY}} placeholders inside strings', () => {
    const o = op(doc({ body: body('application/json', { a: 1 }) }))
    expect(bodyInput(api(o), o, base)).toEqual({ body: { a: 1 } })
    expect(bodyInput(api(o), o, { ...base, vals: { body: '{"who":"{{NAME}}"}' } })).toEqual({ body: { who: '{{NAME}}' } })
    expect(bodyInput(api(o), o, { ...base, vals: { body: '{nope' } })).toBe('The JSON body isn’t valid.')
  })
  it('form: rows from the example, repeated names become lists', () => {
    const o = op(doc({ body: body('application/x-www-form-urlencoded', { q: 'a b', n: 3 }) }))
    expect(bodyInput(api(o), o, { ...base, kind: 'form' })).toEqual({ form: { q: 'a b', n: '3' } })
    expect(bodyInput(api(o), o, { ...base, kind: 'form', form: [{ name: 'tag', value: 'x' }, { name: 'tag', value: 'y' }, { name: '', value: 'ignored' }] })).toEqual({ form: { tag: ['x', 'y'] } })
  })
  it('multipart: binary fields become file parts, text stays text, files go as base64', () => {
    const o = op(doc({ body: body('multipart/form-data', { title: 'Report', file: 'string' }, fields) }))
    const start = rowsFromExample(o, { title: 'Report', file: 'string' })
    expect(start).toEqual([{ name: 'title', value: 'Report' }, { name: 'file', filename: '', type: '', b64: '', size: 0 }, ])
    const file: FilePart = { name: 'file', filename: 'a.txt', type: 'text/plain', b64: 'aGk=', size: 2 }
    expect(bodyInput(api(o), o, { ...base, kind: 'multipart', parts: [{ name: 'title', value: 'R' }, file, { name: 'empty', filename: '', type: '', b64: '', size: 0 }] }))
      .toEqual({ multipart: [{ name: 'title', value: 'R' }, { name: 'file', content_base64: 'aGk=', filename: 'a.txt', content_type: 'text/plain' }] })
  })
  it('multipart: refuses files over the proxy limit before sending', () => {
    const o = op(doc({ body: body('multipart/form-data', {}) }))
    const big: FilePart = { name: 'f', filename: 'big', type: '', b64: 'AAAA', size: 300 * 1024 }
    expect(bodyInput(api(o), o, { ...base, kind: 'multipart', parts: [big] })).toMatch(/KB/)
  })
  it('raw: sends the text with the chosen Content-Type', () => {
    const o = op(doc({ body: body('text/csv', 'a,b') }))
    expect(bodyInput(api(o), o, { ...base, kind: 'raw', raw: 'a,b\n1,2' })).toEqual({ body: 'a,b\n1,2', headers: { 'Content-Type': 'text/csv' } })
    expect(bodyInput(api(o), o, { ...base, kind: 'raw', raw: '<x/>', rawType: 'application/xml' })).toEqual({ body: '<x/>', headers: { 'Content-Type': 'application/xml' } })
  })
})

describe('code samples follow the body type', () => {
  const o = op(doc({ body: body('application/json', {}) }))
  const a = api(o)
  it('curl', () => {
    expect(curlOf(a, o, 'http://x', { kind: 'form', rows: [{ name: 'q', value: "it's" }] })).toContain(`--data-urlencode 'q=it'\\''s'`)
    expect(curlOf(a, o, 'http://x', { kind: 'multipart', parts: [{ name: 't', value: 'v' }, { name: 'f', filename: 'a.png' }] })).toMatch(/-F 't=v'[\s\S]*-F 'f=@a\.png'/)
    expect(curlOf(a, o, 'http://x', { kind: 'raw', text: 'x', type: 'text/csv' })).toContain('Content-Type: text/csv')
  })
  it('javascript and python', () => {
    const form = { kind: 'form' as const, rows: [{ name: 'q', value: 'a' }] }
    expect(codeSample('js', a, o, 'http://x/i', 'http://x', form)).toContain('new URLSearchParams([["q","a"]])')
    expect(codeSample('py', a, o, 'http://x/i', 'http://x', form)).toContain('data={')
    const mp = { kind: 'multipart' as const, parts: [{ name: 'f', filename: 'a.png' }] }
    expect(codeSample('js', a, o, 'http://x/i', 'http://x', mp)).toContain('new FormData()')
    expect(codeSample('py', a, o, 'http://x/i', 'http://x', mp)).toContain('files={"f": open("a.png", "rb")}')
  })
})

describe('docs from the service land on their operation', () => {
  it('matches by method and path and keeps media types, fields and responses', () => {
    const dto: DocsDto = { operations: [{
      method: 'POST', path: '/items/{id}', description: 'Makes **one**.',
      parameters: [{ name: 'id', location: 'path', required: true, description: '', type: 'string', example: null }, { name: 'c', location: 'trace', required: false, description: '', type: 'string', example: null }],
      request_body: { media_type: 'multipart/form-data', media_types: ['multipart/form-data'], required: true, example: { a: 1 }, example_source: 'generated', fields: [] },
      responses: [{ status: '201', description: 'Created', media_type: 'application/json', example: { id: 1 }, example_source: 'generated', fields: [] }],
    }] }
    const [a, b] = withDocs([op(undefined, 'POST', '/items/{id}'), op(undefined, 'GET', '/other')], dto)
    expect(a.doc?.params.map((p) => p.name)).toEqual(['id'])
    expect(a.doc?.body?.mediaType).toBe('multipart/form-data')
    expect(a.doc?.responses[0].status).toBe('201')
    expect(b.doc).toBeUndefined()
    expect(withDocs([b], undefined)).toEqual([b])
  })
})

describe('one fields form, encoded as the contract asks', () => {
  const both = (example: unknown, fields: OpDoc['body'] extends infer B ? (B extends { fields: infer F } ? F : never) : never = [], types = ['application/json', 'application/x-www-form-urlencoded']) =>
    op(doc({ body: { ...body(types[0], example, fields), mediaTypes: types } }))
  const pet = both({ id: 10, name: 'doggie', tags: [{ id: 0 }], ok: true })

  it('types fields from the example and the schema', () => {
    const o = both({ title: 'x' }, [{ path: 'file', type: 'string (binary)', required: false, description: '', constraints: [] }, { path: 'n', type: 'integer', required: true, description: '', constraints: [] }])
    expect(fieldsFrom(o, { title: 'x' })).toEqual([{ name: 'title', type: 'text', value: 'x' }, { name: 'file', type: 'file', value: '', file: { filename: '', type: '', b64: '', size: 0 } }, { name: 'n', type: 'number', value: '' }])
    expect(fieldsFrom(pet, { id: 10, tags: [], ok: true }).map((f) => f.type)).toEqual(['number', 'json', 'boolean'])
  })
  it('prefers JSON and keeps types and nesting', () => {
    expect(encodeFields(pet, fieldsFrom(pet, { id: 10, name: 'doggie', tags: [{ id: 0 }], ok: true }))).toEqual({ enc: 'json', sent: { body: { id: 10, name: 'doggie', tags: [{ id: 0 }], ok: true } } })
    expect(encodeFields(pet, [{ name: 'id', type: 'number', value: 'ten' }])).toBe('id should be a number.')
    expect(encodeFields(pet, [{ name: 'id', type: 'number', value: '{{ID}}' }])).toEqual({ enc: 'json', sent: { body: { id: '{{ID}}' } } })
  })
  it('a file turns the body into multipart when the contract takes it, and is refused when it does not', () => {
    const file: Field = { name: 'photo', type: 'file', value: '', file: { filename: 'a.png', type: 'image/png', b64: 'aGk=', size: 2 } }
    const mp = both({}, [], ['application/json', 'multipart/form-data'])
    expect(encodeFields(mp, [{ name: 'title', type: 'text', value: 'R' }, file])).toEqual({ enc: 'multipart', sent: { multipart: [{ name: 'title', value: 'R' }, { name: 'photo', content_base64: 'aGk=', filename: 'a.png', content_type: 'image/png' }] } })
    expect(encodeFields(pet, [file])).toMatch(/doesn’t take files/)
  })
  it('falls back to form fields when the API takes nothing else', () => {
    const o = both({}, [], ['application/x-www-form-urlencoded'])
    const out = encodeFields(o, [{ name: 'q', type: 'text', value: 'a b' }, { name: 'q', type: 'text', value: 'c' }])
    expect(out).toEqual({ enc: 'form', sent: { form: { q: ['a b', 'c'] } } })
    expect(typeof out !== 'string' && preview(out.enc, out.sent)).toBe('q=a+b&q=c')
  })
  it('the draft sends and samples what the fields encode to', () => {
    const d: Draft = { vals: {}, kind: 'fields', tab: '', fields: [{ name: 'q', type: 'text', value: 'x' }] }
    const o = both({}, [], ['application/x-www-form-urlencoded'])
    expect(bodyInput(api(o), o, d)).toEqual({ form: { q: 'x' } })
    expect(bodySpec(api(o), o, d)).toEqual({ kind: 'form', rows: [{ name: 'q', value: 'x' }] })
  })
})
