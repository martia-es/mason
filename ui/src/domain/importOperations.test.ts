import { describe, expect, it } from 'vitest'
import { importOperations } from './importOperations'

const base = {
  openapi: '3.1.0',
  paths: { '/a/{id}': { get: { operationId: 'getA', summary: 'mine' } } },
  components: { schemas: { Item: { type: 'object' } } },
}

describe('importOperations', () => {
  it('adds only what is missing and renames what clashes', () => {
    const out = importOperations(base, `
openapi: 3.0.3
paths:
  /a/{key}:
    get: {summary: theirs}
  /b:
    parameters: [{in: query, name: q}]
    post:
      operationId: getA
      responses:
        "200": {content: {application/json: {schema: {$ref: "#/components/schemas/Item"}}}}
components:
  schemas:
    Item: {type: string, nullable: true}
`)
    const doc = out.doc as any
    expect(out.added).toEqual(['POST /b'])
    expect(out.skipped).toEqual(['GET /a/{key}'])
    expect(doc.paths['/a/{id}'].get.summary).toBe('mine')
    expect(doc.paths['/b'].post.operationId).toBe('getA_2')
    expect(doc.paths['/b'].post.parameters).toEqual([{ in: 'query', name: 'q' }])
    expect(doc.paths['/b'].post.responses['200'].content['application/json'].schema.$ref).toBe('#/components/schemas/Item_2')
    expect(doc.components.schemas).toEqual({ Item: { type: 'object' }, Item_2: { type: ['string', 'null'] } })
    expect(Object.keys(base.paths)).toEqual(['/a/{id}'])
  })

  it.each([['nope: [', 'Could not read'], ['swagger: "2.0"', 'Swagger 2.0'], ['a: 1', 'not an OpenAPI 3']])('refuses %s', (text, message) => {
    expect(() => importOperations(base, text)).toThrow(message)
  })
})
