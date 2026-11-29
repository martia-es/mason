import { describe, expect, it } from 'vitest'
import { emptyDraft, inferModels, newEndpoint, problems, toSpec } from './builder'
import { parseSpec } from './openapi'

describe('builder', () => {
  it('infers nested models, lists and number kinds from an example', () => {
    const { root, models } = inferModels({ id: 'a', weight: 1.5, qty: 2, tags: ['x'], to: { city: 'Madrid' } }, 'label')
    expect(root).toEqual({ model: 'Label', list: false })
    const label = models.find((m) => m.name === 'Label')!
    expect(label.fields.map((f) => [f.name, f.type, f.list])).toEqual([['id', 'string', false], ['weight', 'number', false], ['qty', 'integer', false], ['tags', 'string', true], ['to', 'ref', false]])
    expect(models.some((m) => m.name === 'LabelTo')).toBe(true)
  })

  it('compiles a draft to an OpenAPI doc that the import page can read', () => {
    const d = { ...emptyDraft(), title: 'Shipping', models: [{ name: 'Label', fields: [{ name: 'id', type: 'string' as const, list: false, required: true }] }], endpoints: [{ ...newEndpoint(), method: 'GET' as const, path: '/labels/{id}', responses: [{ status: '200', desc: 'OK', model: 'Label' }] }] }
    const spec = toSpec(d)
    expect(spec.paths['/labels/{id}'].get.parameters[0]).toMatchObject({ name: 'id', in: 'path', required: true })
    expect(spec.components.schemas.Label.required).toEqual(['id'])
    const parsed = parseSpec(JSON.stringify(spec))
    expect(parsed.ops).toHaveLength(1)
    expect(parsed.errors).toEqual([])
  })

  it('reports what blocks the import', () => {
    expect(problems(emptyDraft())).toEqual(['Give the API a name.', 'Add at least one endpoint.'])
  })
})
