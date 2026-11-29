import type { Method, PolicyState, RuleId } from './types'

export interface ParsedOp { method: Method; path: string; summary: string }
export interface Parsed {
  errors: [string, string][]
  ops: ParsedOp[]
  tags: string[]
  ver?: string
  /** `servers[].url` as written (may be relative or templated). */
  servers: string[]
  /** Names under components.securitySchemes. */
  schemes: string[]
  title?: string
  version?: string
  desc?: string
  hasPaths?: boolean
  has4xx?: boolean
  fs: [RuleId, string][]
  score: number
}

/** Rewrites only the `openapi` version field to 3.1.0 (does not convert 3.0-specific syntax such as `nullable`). */
export const upgradeTo31 = (text: string) =>
  /^\s*[{[]/.test(text)
    ? text.replace(/("openapi"\s*:\s*)"[^"]*"/, '$1"3.1.0"')
    : text.replace(/^(openapi:\s*)["']?[\d.]+["']?/m, '$1"3.1.0"')

/** Absolute base URL for the first usable server, resolving a relative one against where the contract was fetched from. */
export function baseUrlOf(servers: string[], sourceUrl?: string): string | undefined {
  for (const raw of servers) {
    if (/\{[^}]*\}/.test(raw)) continue // templated server: cannot be guessed
    try {
      const u = new URL(raw, sourceUrl)
      if (/^https?:$/.test(u.protocol)) return u.href.replace(/\/$/, '')
    } catch { /* relative and nothing to resolve it against */ }
  }
}

/** `env://MASON_SECRET_<API>_<ENV>_<SCHEME>`, the reference Mason expects; the value itself is set on the server. */
export const secretRef = (slug: string, env: string, scheme: string) =>
  'env://MASON_SECRET_' + [slug, env, scheme].map((x) => x.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')).join('_')

const HTTP = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options']

export const slugify = (t?: string) =>
  (t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

/**
 * A deliberately small OpenAPI reader: enough to validate the contract and show what Mason found
 * before anything is saved. The real service does the authoritative validation.
 */
export function parseSpec(text: string): Parsed {
  const out: Parsed = { errors: [], ops: [], tags: [], servers: [], schemes: [], fs: [], score: 100 }
  if (!text.trim()) return out
  if (/^\s*[{[]/.test(text)) {
    let json: any
    try { json = JSON.parse(text) } catch (e) {
      out.errors.push(['<root>', 'Not valid JSON: ' + (e as Error).message.slice(0, 80)])
      return out
    }
    out.ver = String(json.openapi || '')
    out.title = json.info?.title
    out.version = json.info?.version
    out.desc = json.info?.description
    out.tags = (json.tags || []).map((t: any) => t.name).filter(Boolean)
    out.hasPaths = !!json.paths
    out.servers = (json.servers || []).map((x: any) => x?.url).filter((u: unknown): u is string => typeof u === 'string')
    out.schemes = Object.keys(json.components?.securitySchemes || {})
    out.has4xx = JSON.stringify(json.paths || {}).search(/"[45]\d\d"/) >= 0
    for (const [p, item] of Object.entries<any>(json.paths || {}))
      for (const m of HTTP) if (item?.[m]) out.ops.push({ method: m.toUpperCase() as Method, path: p, summary: item[m].summary || '' })
  } else {
    out.ver = (text.match(/^openapi:\s*["']?([\d.]+)/m) || [])[1]
    out.title = (text.match(/^\s{2}title:\s*["']?(.+?)["']?\s*$/m) || [])[1]
    out.version = (text.match(/^\s{2}version:\s*["']?([\w.\-+]+)["']?/m) || [])[1]
    out.desc = (text.match(/^\s{2}description:\s*(.+)$/m) || [])[1]
    out.hasPaths = /^paths:/m.test(text)
    const sv = text.match(/^servers:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m)
    if (sv) out.servers = [...sv[1].matchAll(/url:\s*["']?([^\s"']+)/g)].map((m) => m[1])
    const ss = text.match(/^ {2}securitySchemes:\s*\n((?: {4,}.*\n?|\s*\n)*)/m)
    if (ss) out.schemes = [...ss[1].matchAll(/^ {4}["']?([\w.-]+)["']?:\s*$/gm)].map((m) => m[1])
    out.has4xx = /["']?[45]\d\d["']?\s*:/.test(text)
    const tb = text.match(/^tags:\s*\n((?:[ \t]+.*\n?)*)/m)
    if (tb) out.tags = [...tb[1].matchAll(/name:\s*([\w-]+)/g)].map((m) => m[1])
    let inPaths = false
    let cur: string | null = null
    let op: ParsedOp | null = null
    for (const line of text.split('\n')) {
      if (/^paths:/.test(line)) { inPaths = true; continue }
      if (inPaths && /^\S/.test(line)) inPaths = false
      if (!inPaths) continue
      let m: RegExpMatchArray | null
      if ((m = line.match(/^ {2}["']?(\/[^\s"':]*(?:\{[^}]*\}[^\s"':]*)*)["']?:\s*$/))) { cur = m[1]; op = null }
      else if (cur && (m = line.match(/^ {4}(get|put|post|delete|patch|head|options):/))) { op = { method: m[1].toUpperCase() as Method, path: cur, summary: '' }; out.ops.push(op) }
      else if (op && (m = line.match(/^ {6}summary:\s*["']?(.+?)["']?\s*$/))) op.summary = m[1]
    }
  }
  if (!out.ver || !out.ver.startsWith('3.1')) out.errors.push(['openapi', out.ver ? `Mason only accepts OpenAPI 3.1.x and this contract is ${out.ver}. Use “Convert to 3.1” to change the version.` : 'Add a line \`openapi: 3.1.0\` at the top of the contract.'])
  if (!out.title || !out.version) out.errors.push(['info', 'Add an `info:` block with `title` and `version` at the top of the contract.'])
  if (!out.hasPaths) out.errors.push(['paths', 'Add a `paths:` section with at least one operation.'])
  else if (!out.ops.length) out.errors.push(['paths', 'No operations found under paths.'])
  const nos = out.ops.filter((o) => !o.summary)
  nos.slice(0, 3).forEach((o) => out.fs.push(['operation-summary', `${o.method} ${o.path} has no summary.`]))
  if (nos.length > 3) out.fs.push(['operation-summary', `${nos.length - 3} more operations have no summary.`])
  if (out.ops.length && !out.has4xx) out.fs.push(['error-responses', 'No operation declares a 4xx or 5xx response.'])
  out.score = 100 - 5 * out.fs.length
  return out
}

const WEIGHT = { error: 15, warning: 5, info: 0 }

/** Applies a team's policy (falling back to the default one) to the raw findings. */
export function applyPolicy(sp: Parsed, team: PolicyState | undefined, base: PolicyState) {
  const rules = team?.rules ?? {}
  const rule = (id: string) => rules[id] ?? base.rules[id]
  const fs = sp.fs.filter(([id]) => rule(id)?.enabled ?? true)
  const score = Math.max(0, 100 - fs.reduce((sum, [id]) => sum + WEIGHT[rule(id)?.severity ?? 'warning'], 0))
  const threshold = team?.threshold || base.threshold
  return { fs, score, threshold }
}

export const SAMPLE = `openapi: 3.1.0
info:
  title: Shipping Labels
  version: 1.0.0
  description: Create and download shipping labels.
tags:
  - name: logistics
paths:
  /labels:
    get:
      summary: List labels
      responses:
        "200": { description: OK }
    post:
      summary: Create a label
      responses:
        "201": { description: Created }
  /labels/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema: { type: string }
    get:
      responses:
        "200": { description: OK }
    delete:
      summary: Void a label
      responses:
        "204": { description: No content }`
