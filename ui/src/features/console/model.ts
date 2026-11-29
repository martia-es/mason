import { latestPub, shown } from '../../domain/rules'
import { defaultParam, paramsOf, type Param } from '../../domain/samples'
import type { Api, Operation, Version } from '../../domain/types'

export interface Hit { a: Api; o: Operation; i: number; v: Version }
export const hitKey = (h: Pick<Hit, 'a' | 'i'>) => `${h.a.slug}:${h.i}`

/** Operations to list: one API (any version) or the latest published version of every API. */
export function endpointHits(apis: Api[], slug: string | undefined, version: string | null, q: string, method: string): Hit[] {
  const needle = q.trim().toLowerCase()
  const hits: Hit[] = []
  for (const a of apis) {
    if (slug && a.slug !== slug) continue
    const v = slug ? (a.versions.find((x) => x.v === version) ?? shown(a)) : latestPub(a)
    if (!v) continue
    a.ops.forEach((o, i) => {
      if ((!method || o.method === method) && (!needle || `${o.path} ${o.summary} ${a.name}`.toLowerCase().includes(needle))) hits.push({ a, o, i, v })
    })
  }
  return hits.sort((x, y) => x.a.slug.localeCompare(y.a.slug) || x.o.path.localeCompare(y.o.path) || x.o.method.localeCompare(y.o.method))
}

export type BodyKind = 'json' | 'form' | 'multipart' | 'raw'
export interface Draft {
  vals: Record<string, string>
  kind: BodyKind
  tab: string
}

export const paramValue = (vals: Draft['vals'], p: Param) => vals[`${p.loc}:${p.name}`] ?? defaultParam(p.name)

export function buildUrl(base: string, a: Api, o: Operation, vals: Draft['vals']) {
  const ps = paramsOf(a, o)
  const path = o.path.replace(/\{(\w+)\}/g, (m, n: string) => paramValue(vals, { name: n, loc: 'path' } as Param) || m)
  const qs = ps
    .filter((p) => p.loc === 'query')
    .map((p) => [p.name, paramValue(vals, p)] as const)
    .filter(([, x]) => x !== '')
    .map(([k, x]) => `${k}=${encodeURIComponent(x)}`)
    .join('&')
  return base + path + (qs ? '?' + qs : '')
}
