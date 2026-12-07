import { describe, expect, it } from 'vitest'
import { emptyGuided, guidedProblems, mergeContracts, newGuidedResource, newPField, toResourceRequest } from './patterns'

describe('guided designer', () => {
  it('is not ready until the resource is named', () => {
    expect(guidedProblems(emptyGuided())[0]).toMatch(/name the resource/i)
    expect(toResourceRequest(emptyGuided().resources[0], emptyGuided())).toBeUndefined()
  })

  it('builds a CRUD request, skipping unnamed fields and splitting enum values', () => {
    const form = emptyGuided()
    const resource = { ...form.resources[0], resource: ' Shipping Label ', fields: [{ ...newPField(), name: 'carrier', required: true }, { ...newPField(), name: 'status', type: 'enum' as const, values: 'a, b ,' }, newPField()] }
    expect(toResourceRequest(resource, form)).toMatchObject({
      pattern: 'crud', resource: 'Shipping Label', version: '1.0.0',
      operations: ['list', 'get', 'create', 'update', 'delete'],
      fields: [{ name: 'carrier', type: 'string', required: true, enum: [] }, { name: 'status', type: 'enum', required: false, enum: ['a', 'b'] }],
    })
  })

  it('validates each resource and its selected pattern', () => {
    const action = { ...newGuidedResource(), pattern: 'action' as const, resource: 'Label' }
    expect(guidedProblems({ ...emptyGuided(), resources: [action] })).toEqual(['say what the action does, for example “cancel”.'])
    expect(toResourceRequest({ ...action, verb: 'cancel' }, emptyGuided())).toMatchObject({ pattern: 'action', verb: 'cancel', input_fields: [], result_fields: [] })
    expect(guidedProblems({ ...emptyGuided(), resources: [{ ...newGuidedResource(), resource: 'Products', ops: [] }] })).toEqual(['select at least one operation.'])
    expect(toResourceRequest({ ...newGuidedResource(), pattern: 'async_job', resource: 'Label Export', cancellable: false }, emptyGuided())).toMatchObject({ pattern: 'async_job', cancellable: false })
  })

  it('a custom resource is checked with its own requests and never goes to the generator', () => {
    const custom = newGuidedResource('r', 'custom')
    expect(toResourceRequest(custom, emptyGuided())).toBeUndefined()
    expect(guidedProblems({ ...emptyGuided(), resources: [custom] })).toEqual(['Add at least one endpoint.'])
    const endpoint = { method: 'GET' as const, path: '/labels', summary: '', tag: '', params: [], responses: [{ status: '200', desc: 'OK' }] }
    expect(guidedProblems({ ...emptyGuided(), resources: [{ ...custom, endpoints: [endpoint] }] })).toEqual([])
  })

  it('merges resource paths, schemas and tags into one API contract', () => {
    const contract = mergeContracts([
      { paths: { '/products': { get: {} } }, tags: [{ name: 'Products' }], components: { schemas: { Product: {}, ProductPage: {}, Error: {} } } },
      { paths: { '/users': { get: {} } }, tags: [{ name: 'Users' }], components: { schemas: { User: {}, UserPage: {}, Error: {} } } },
    ], 'Store API', '1.2.0', 'Storefront')
    const parsed = JSON.parse(contract)
    expect(parsed.info).toEqual({ title: 'Store API', version: '1.2.0', description: 'Storefront' })
    expect(Object.keys(parsed.paths)).toEqual(['/products', '/users'])
    expect(Object.keys(parsed.components.schemas)).toEqual(['Product', 'ProductPage', 'Error', 'User', 'UserPage'])
    expect(parsed.tags).toEqual([{ name: 'Products' }, { name: 'Users' }])
    expect(() => mergeContracts([{ paths: { '/products': {} } }, { paths: { '/products': {} } }], '', '', '')).toThrow(/same path/)
  })
})
