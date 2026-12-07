import { describe, expect, it } from 'vitest'
import { canonicalJson, diffLines, toHunks } from './textDiff'

const apply = (lines: ReturnType<typeof diffLines>) => ({
  old: lines.filter((l) => l.kind !== 'add').map((l) => l.text).join('\n'),
  new: lines.filter((l) => l.kind !== 'del').map((l) => l.text).join('\n'),
})

describe('diffLines', () => {
  it('reconstructs both texts and marks only what changed', () => {
    const a = 'a\nb\nc\nd\ne', b = 'a\nc\nd\nX\ne\nf'
    const d = diffLines(a, b)
    expect(apply(d)).toEqual({ old: a, new: b })
    expect(d.filter((l) => l.kind === 'del').map((l) => l.text)).toEqual(['b'])
    expect(d.filter((l) => l.kind === 'add').map((l) => l.text)).toEqual(['X', 'f'])
  })
  it('handles empty and identical texts', () => {
    expect(diffLines('', '')).toEqual([])
    expect(diffLines('', 'x').map((l) => l.kind)).toEqual(['add'])
    expect(toHunks(diffLines('a\nb', 'a\nb'))).toEqual([])
  })
  it('groups changes into hunks with 3 lines of context, like git', () => {
    const a = Array.from({ length: 20 }, (_, i) => `l${i}`)
    const b = [...a]; b[2] = 'X'; b[17] = 'Y'
    const h = toHunks(diffLines(a.join('\n'), b.join('\n')))
    expect(h).toHaveLength(2)
    expect(h[0]).toMatchObject({ aStart: 1, aLen: 6, bStart: 1, bLen: 6 })
    expect(h[1]).toMatchObject({ aStart: 15, aLen: 6, bStart: 15, bLen: 6 })
  })
})

it('canonicalJson sorts keys at every level', () => {
  expect(canonicalJson({ b: 1, a: { d: [{ z: 1, y: 2 }], c: 0 } })).toBe(canonicalJson({ a: { c: 0, d: [{ y: 2, z: 1 }] }, b: 1 }))
})
