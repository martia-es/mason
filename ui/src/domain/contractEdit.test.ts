import { describe, expect, it } from 'vitest'
import * as C from './contractEdit'

const base = (): C.Doc => ({
  openapi: '3.1.0',
  info: { title: 'Orders', version: '1.0.0' },
  'x-owner': 'team-a',
  paths: {
    '/orders': {
      get: {
        summary: 'List', parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }, { $ref: '#/components/parameters/Page' }],
        responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Order' } } } } }, '404': { description: 'nope' } },
      },
      post: { requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/NewOrder' } } } }, responses: { '201': { description: 'created' } } },
    },
  },
  components: {
    parameters: { Page: { name: 'page', in: 'query', schema: { type: 'integer' } } },
    schemas: {
      Order: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, total: { type: 'number' }, address: { $ref: '#/components/schemas/Address' }, tags: { type: 'array', items: { type: 'string' } } } },
      NewOrder: { type: 'object', properties: { sku: { type: 'string', maxLength: 5 } } },
      Address: { type: 'object', properties: { city: { type: 'string' } } },
    },
  },
})

describe('edit', () => {
  it('never touches the document it was given', () => {
    const d = base()
    const out = C.edit(d, (x) => { x.info.version = '2.0.0' })
    expect(d.info.version).toBe('1.0.0')
    expect(out.info.version).toBe('2.0.0')
    expect(out['x-owner']).toBe('team-a') // what the editor does not know about survives
  })
  it('reads JSON objects only', () => {
    expect(C.parseDoc('{"a":1}')).toEqual({ a: 1 })
    expect(C.parseDoc('a: 1')).toEqual({ a: 1 })
    expect([C.parseDoc('a: ['), C.parseDoc('[1]'), C.parseDoc('null')]).toEqual([undefined, undefined, undefined])
  })
})

describe('operations', () => {
  it('lists, adds and removes them', () => {
    const d = base()
    expect(C.listOps(d).map((o) => o.key)).toEqual(['GET /orders', 'POST /orders'])
    const key = C.addOperation(d, 'delete', 'orders/{id}')
    expect(key).toBe('DELETE /orders/{id}')
    expect(d.paths['/orders/{id}'].delete.responses).toEqual({ '200': { description: 'OK' } })
    C.removeOperation(d, key)
    expect(d.paths['/orders/{id}']).toBeUndefined() // an emptied path goes away
    C.removeOperation(d, 'POST /orders')
    expect(Object.keys(d.paths['/orders'])).toEqual(['get'])
  })
  it('sets and clears texts and the deprecated flag', () => {
    const op = C.opAt(base(), 'GET /orders')!
    C.setOpText(op, 'summary', 'All orders')
    C.setOpText(op, 'description', 'Long')
    C.setOpText(op, 'description', '')
    C.setDeprecated(op, true)
    expect(op).toMatchObject({ summary: 'All orders', deprecated: true })
    expect('description' in op).toBe(false)
    C.setDeprecated(op, false)
    expect('deprecated' in op).toBe(false)
  })
})

describe('parameters', () => {
  it('shows referenced ones read-only and edits the others', () => {
    const d = base()
    const op = C.opAt(d, 'GET /orders')!
    expect(C.paramRows(d, op).map((p) => [p.name, p.in, p.type, p.readonly])).toEqual([['limit', 'query', 'integer', false], ['page', 'query', 'integer', true]])
    C.setParam(op, 0, { name: 'size', type: 'string', required: true, description: 'Page size' })
    C.setParam(op, 1, { name: 'hacked' }) // a shared parameter is not edited from here
    expect(op.parameters[0]).toEqual({ name: 'size', in: 'query', schema: { type: 'string' }, required: true, description: 'Page size' })
    expect(op.parameters[1]).toEqual({ $ref: '#/components/parameters/Page' })
  })
  it('adds with unique names, removes, and path parameters are always required', () => {
    const op = C.opAt(base(), 'GET /orders')!
    C.addParam(op); C.addParam(op)
    expect(op.parameters.map((p: C.Doc) => p.name)).toEqual(['limit', undefined, 'param1', 'param2'])
    C.setParam(op, 2, { in: 'path' })
    C.setParam(op, 2, { required: false })
    expect(op.parameters[2].required).toBe(true)
    C.removeParam(op, 3)
    const lone = { parameters: [{ name: 'a', in: 'query' }] }
    C.removeParam(lone, 0)
    expect('parameters' in lone).toBe(false)
  })
})

describe('schemas', () => {
  it('finds the object behind a reference or a list, and says when it is shared', () => {
    const d = base()
    const res = C.objectSchema(d, d.paths['/orders'].get.responses['200'].content['application/json'].schema)!
    expect(res).toMatchObject({ shared: 'Order', list: true })
    expect(C.objectSchema(d, { oneOf: [] })).toBeUndefined()
    expect(C.objectSchema(d, { type: 'string' })).toBeUndefined()
  })
  it('describes fields, marking structures as read-only', () => {
    const d = base()
    const rows = C.fieldRows(d, d.components.schemas.Order)
    expect(rows.map((r) => [r.name, r.type, r.required, r.readonly])).toEqual([
      ['id', 'string', true, false], ['total', 'number', false, false], ['address', '→ Address', false, true], ['tags', 'array of string', false, true],
    ])
  })
  it('adds, renames (following required), retypes and removes fields', () => {
    const s = base().components.schemas.Order
    C.addField(s)
    expect(Object.keys(s.properties)).toContain('field1')
    C.setField(s, 'id', { name: 'orderId' })
    expect(Object.keys(s.properties)[0]).toBe('orderId') // keeps its place
    expect(s.required).toEqual(['orderId'])
    C.setField(s, 'total', { type: 'integer', required: true, description: 'Cents' })
    expect(s.required).toEqual(['orderId', 'total'])
    expect(s.properties.total).toEqual({ type: 'integer', description: 'Cents' })
    C.setField(s, 'total', { required: false })
    C.removeField(s, 'orderId')
    expect('required' in s).toBe(false)
    C.setField(s, 'total', { name: 'tags' }) // never overwrites another field
    expect(s.properties.total).toBeDefined()
  })
  it('sets constraints with the right types and clears them when emptied', () => {
    const s = base().components.schemas.NewOrder
    C.setField(s, 'sku', { minLength: '2', maxLength: '', pattern: '^[A-Z]+$', format: 'uuid', enum: 'AB, CD' })
    expect(s.properties.sku).toEqual({ type: 'string', minLength: 2, pattern: '^[A-Z]+$', format: 'uuid', enum: ['AB', 'CD'] })
    C.setField(s, 'sku', { type: 'integer' })
    C.setField(s, 'sku', { enum: '1, 2', minimum: '0' })
    expect(s.properties.sku.enum).toEqual([1, 2])
    expect(s.properties.sku.minimum).toBe(0)
    C.setField(s, 'sku', { enum: '', pattern: '' })
    expect('enum' in s.properties.sku || 'pattern' in s.properties.sku).toBe(false)
  })
})

describe('request body and responses', () => {
  it('adds and removes a body, and toggles required through a reference', () => {
    const d = base()
    const get = C.opAt(d, 'GET /orders')!
    expect(C.bodyOf(d, get)).toBeUndefined()
    C.addBody(get)
    expect(C.bodyOf(d, get)).toMatchObject({ media: 'application/json', required: false })
    C.setBodyRequired(d, get, true)
    expect(C.bodyOf(d, get)!.required).toBe(true)
    C.removeBody(get)
    expect('requestBody' in get).toBe(false)
  })
  it('lists responses and edits them', () => {
    const d = base()
    const op = C.opAt(d, 'GET /orders')!
    expect(C.responseRows(d, op)).toEqual([
      { status: '200', description: 'ok', media: 'application/json', hasSchema: true }, { status: '404', description: 'nope', media: '', hasSchema: false },
    ])
    C.addResponse(op, '500'); C.addResponse(op, '404') // an existing status is kept
    C.setResponseDescription(d, op, '500', 'Boom')
    C.addResponseBody(d, op, '500')
    expect(C.responseRows(d, op).at(-1)).toMatchObject({ status: '500', description: 'Boom', hasSchema: true })
    C.removeResponseBody(d, op, '500')
    C.removeResponse(op, '404')
    expect(Object.keys(op.responses)).toEqual(['200', '500'])
  })
})
