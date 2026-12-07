import { describe, expect, it } from 'vitest'
import { addToContract } from './patterns'

const base = { paths: { '/a': { get: { operationId: 'listA' } } }, components: { schemas: { A: { type: 'object' } } } }

describe('addToContract', () => {
  it('adds methods, paths and schemas without mutating the original', () => {
    const next = addToContract(base, { paths: { '/a': { post: { operationId: 'createA' } }, '/b': { get: {} } }, components: { schemas: { B: {} } } }) as any
    expect(Object.keys(next.paths['/a'])).toEqual(['post', 'get'])
    expect(Object.keys(next.paths)).toEqual(['/a', '/b'])
    expect(Object.keys(next.components.schemas)).toEqual(['A', 'B'])
    expect(Object.keys(base.paths)).toEqual(['/a'])
  })

  it.each([
    [{ paths: { '/a': { get: {} } } }, 'GET /a already exists.'],
    [{ paths: { '/b': { get: { operationId: 'listA' } } } }, 'operationId listA'],
    [{ components: { schemas: { A: { type: 'string' } } } }, 'schema named A'],
  ])('refuses to overwrite %j', (generated, message) => {
    expect(() => addToContract(base, generated)).toThrow(message)
  })
})
