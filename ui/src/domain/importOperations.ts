import { isObj, parseDoc, type Doc } from './contractEdit'

type Node = Record<string, any>
export interface Imported { doc: Doc; added: string[]; skipped: string[] }

const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace']
const REF = /^#\/components\/([^/]+)\/(.+)$/
const shape = (path: string) => path.replace(/\{[^}]*\}/g, '{}')
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Adds to `base` the operations of another contract that it doesn't have yet, with the components they use.
 * Nothing that exists is changed: a clashing component or operationId of the incoming one is renamed.
 */
export function importOperations(base: Doc, text: string): Imported {
  const source = parseDoc(text) as Node | undefined
  if (!source) throw new Error('Could not read the contract. Use OpenAPI 3 in JSON or YAML.')
  if (source.swagger) throw new Error('Swagger 2.0 is not supported. Convert it to OpenAPI 3 first.')
  if (!String(source.openapi).startsWith('3') || !isObj(source.paths)) throw new Error('This is not an OpenAPI 3 contract with paths.')

  const doc = structuredClone(base) as Node
  const paths: Node = (doc.paths ??= {})
  const old = String(source.openapi).startsWith('3.0')
  const names = new Map<string, string>()

  /** True when the component and everything it points to are already in the contract, unchanged. */
  const same = (section: string, name: string, seen = new Set<string>()): boolean => {
    if (seen.has(`${section}/${name}`)) return true
    seen.add(`${section}/${name}`)
    const mine = (base as Node).components?.[section]?.[name]
    const theirs = source.components?.[section]?.[name]
    if (mine === undefined || !equal(mine, adapt(theirs))) return false
    return [...JSON.stringify(theirs).matchAll(/"(#\/components\/[^"]+)"/g)].every(([, ref]) => {
      const [, s, n] = ref.match(REF) ?? []
      return !s || same(s, n, seen)
    })
  }
  /** Copies a component once and returns the name it has in the result. */
  const copy = (section: string, name: string): string => {
    const key = `${section}/${name}`
    const done = names.get(key)
    if (done) return done
    const theirs = source.components?.[section]?.[name]
    if (theirs === undefined || same(section, name)) return name
    const target: Node = ((doc.components ??= {})[section] ??= {})
    let free = name
    for (let n = 2; target[free] !== undefined; n++) free = `${name}_${n}`
    names.set(key, free)
    target[free] = {} // reserved, so a schema that points to itself ends
    target[free] = rewrite(theirs)
    return free
  }
  /** OpenAPI 3.0 `nullable` has no meaning in 3.1. */
  function adapt(node: unknown): any {
    if (Array.isArray(node)) return node.map(adapt)
    if (!isObj(node)) return node
    const out: Node = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, adapt(v)]))
    if (old && out.nullable === true && typeof out.type === 'string') { out.type = [out.type, 'null']; delete out.nullable }
    return out
  }
  function rewrite(node: unknown): any {
    const walk = (value: unknown): any => {
      if (Array.isArray(value)) return value.map(walk)
      if (isObj(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]))
      const ref = typeof value === 'string' ? value.match(REF) : null
      return ref ? `#/components/${ref[1]}/${copy(ref[1], ref[2])}` : value
    }
    return walk(adapt(node))
  }

  const ids = new Set<string>(Object.values<any>(paths).flatMap((item) => METHODS.map((m) => item?.[m]?.operationId).filter(Boolean)))
  const known = new Map(Object.keys(paths).map((p) => [shape(p), p]))
  const added: string[] = []
  const skipped: string[] = []
  const tags = new Set<string>()

  for (const [path, item] of Object.entries<any>(source.paths)) {
    const target = known.get(shape(path)) ?? path
    for (const method of METHODS) {
      if (!item?.[method]) continue
      const key = `${method.toUpperCase()} ${path}`
      // `/a/{id}` and `/a/{key}` are the same path to OpenAPI: only one spelling can stay.
      if (target !== path || paths[target]?.[method]) { skipped.push(key); continue }
      const op: Node = structuredClone(item[method])
      const own: Node[] = op.parameters ?? []
      const shared: Node[] = (item.parameters ?? []).filter((p: Node) => !own.some((o) => (p.$ref ? o.$ref === p.$ref : o.in === p.in && o.name === p.name)))
      if (shared.length) op.parameters = [...shared, ...own]
      if (!op.security && source.security && !equal(source.security, (base as Node).security)) op.security = source.security
      if (op.operationId) {
        const id = op.operationId
        for (let n = 2; ids.has(op.operationId); n++) op.operationId = `${id}_${n}`
        ids.add(op.operationId)
      }
      const next = rewrite(op)
      if (next.security) next.security = next.security.map((need: Node) => Object.fromEntries(Object.entries(need).map(([name, scopes]) => [copy('securitySchemes', name), scopes])))
      ;(paths[target] ??= {})[method] = next
      known.set(shape(path), target)
      for (const tag of op.tags ?? []) tags.add(tag)
      added.push(key)
    }
  }
  const fresh = (source.tags ?? []).filter((t: Node) => tags.has(t.name) && !(doc.tags ?? []).some((mine: Node) => mine.name === t.name))
  if (fresh.length) doc.tags = [...(doc.tags ?? []), ...fresh]
  return { doc: doc as Doc, added, skipped }
}
