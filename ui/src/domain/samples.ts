import type { Api, Operation } from './types'

export interface Param {
  name: string
  loc: 'path' | 'query' | 'header' | 'cookie'
  type: string
  req: boolean
  desc: string
  example?: unknown
}

/** Operations from the service know whether they take a body; the mock guesses from the method. */
export const hasBody = (o: Operation) => (o.doc ? !!o.doc.body : ['POST', 'PUT', 'PATCH'].includes(o.method))

export type BodyKind = 'json' | 'form' | 'multipart' | 'raw'

/** The body type a contract's media type calls for. */
export function kindOf(mediaType: string | undefined): BodyKind {
  const t = (mediaType ?? '').toLowerCase()
  if (!t || t.includes('json')) return 'json'
  if (t.startsWith('application/x-www-form-urlencoded')) return 'form'
  if (t.startsWith('multipart/')) return 'multipart'
  return 'raw'
}

export function paramsOf(a: Api, o: Operation): Param[] {
  if (o.doc) return o.doc.params.map((p) => ({ ...p, loc: p.loc as Param['loc'] }))
  const ps: Param[] = (o.path.match(/\{(\w+)\}/g) ?? []).map((p) => ({
    name: p.slice(1, -1),
    loc: 'path',
    type: 'string',
    req: true,
    desc: 'Identifier in the path.',
  }))
  if (a.slug === 'payments' && o.method === 'POST' && o.path === '/payments') {
    ps.push(
      { name: 'Idempotency-Key', loc: 'header', type: 'string (uuid)', req: true, desc: 'Unique per attempt; reuse it to retry safely.' },
      { name: 'dry_run', loc: 'query', type: 'boolean', req: false, desc: 'Validate without creating anything.' },
    )
  }
  return ps
}

export function bodyOf(a: Api, o: Operation): { from: 'contract' | 'schema'; json: unknown } | null {
  if (!hasBody(o)) return null
  if (o.doc?.body) return { from: o.doc.body.from === 'contract' ? 'contract' : 'schema', json: o.doc.body.example ?? {} }
  if (a.slug === 'payments' && o.path === '/payments' && o.method === 'POST')
    return { from: 'contract', json: { amount: 1250, currency: 'EUR', reference: 'order-81723' } }
  if (/capture|cancel|accept|send|match/.test(o.path)) return null
  return { from: 'schema', json: { name: 'string', reference: 'string' } }
}

export function respOf(a: Api, o: Operation): { ok: number; json: unknown } {
  const win = o.doc?.responses.find((r) => /^2\d\d$/.test(r.status))
  if (win) return { ok: Number(win.status), json: win.example ?? null }
  const ok =
    o.method === 'POST' && !/capture|cancel|accept|send|match|evidence/.test(o.path)
      ? 201
      : o.method === 'DELETE'
        ? 204
        : 200
  const item =
    a.slug === 'payments'
      ? { id: '00000000-0000-0000-0000-000000000000', status: 'authorised', created: '2026-01-01T00:00:00Z' }
      : { id: '00000000-0000-0000-0000-000000000000', created: '2026-01-01T00:00:00Z' }
  const list = o.method === 'GET' && !/\{/.test(o.path) && !o.stream
  return { ok, json: ok === 204 ? null : list ? [item] : item }
}

const DESC: Record<string, Record<string, string>> = {
  payments: {
    'GET /payments': 'Returns the payments of your account, newest first.',
    'POST /payments':
      'Creates a payment in the authorised state. Send the same Idempotency-Key to retry safely, so the customer is never charged twice.',
    'GET /payments/{id}': 'Returns one payment with its current status.',
    'PATCH /payments/{id}': 'Updates the metadata of a payment that has not been captured yet.',
    'POST /payments/{id}/capture':
      'Captures an authorised payment. After capture the amount is settled and the payment can only be refunded.',
    'POST /payments/{id}/cancel': 'Cancels a payment that has not been captured. The authorisation is released.',
    'GET /payments/events':
      'Streams payment events as they happen, over server-sent events. Keep the connection open and read each event as it arrives.',
    'POST /payments/{id}/refunds': 'Creates a full or partial refund of a captured payment.',
    'GET /payments/{id}/refunds': 'Lists the refunds of one payment.',
  },
}

export function descOf(a: Api, o: Operation): { text: string; from: 'contract' | 'generated' } | null {
  if (o.doc?.description.trim()) return { text: o.doc.description, from: 'contract' }
  const own = DESC[a.slug]?.[`${o.method} ${o.path}`]
  if (own) return { text: own, from: 'contract' }
  if (!o.summary) return null
  const withParam = /\{/.test(o.path)
  const text = o.stream
    ? 'Streams events as they happen, over server-sent events.'
    : o.method === 'GET'
      ? withParam ? 'Returns the item identified in the path.' : 'Returns a list of items.'
      : o.method === 'POST'
        ? withParam ? 'Runs an action on the item identified in the path.' : 'Creates a new item from the request body.'
        : o.method === 'DELETE'
          ? 'Removes the item identified in the path.'
          : 'Changes the item identified in the path with the request body.'
  return { text: `${o.summary}. ${text}`, from: 'generated' }
}

export const paramDefault = (p: Pick<Param, 'name' | 'example'>) =>
  p.example !== undefined && p.example !== null && typeof p.example !== 'object' ? String(p.example) : defaultParam(p.name)

export const defaultParam = (name: string) =>
  name === 'id'
    ? 'b7c1e3a0'
    : name === 'Idempotency-Key'
      ? '3f8e61c2-9a47-4b1d-8f20-5d6b0c91aa17'
      : name === 'dry_run'
        ? 'true'
        : ''

/** The body of a request in the shape code samples need. File contents are never included. */
export type BodySpec =
  | { kind: 'json'; json: unknown }
  | { kind: 'form'; rows: { name: string; value: string }[] }
  | { kind: 'multipart'; parts: { name: string; value?: string; filename?: string }[] }
  | { kind: 'raw'; text: string; type: string }

const shq = (t: string) => `'${t.replace(/'/g, `'\\''`)}'`

export function curlOf(a: Api, o: Operation, base: string, body: BodySpec | null) {
  const lines = [`curl -X ${o.method} "${base}${o.path}"`, `-H 'Accept: application/json'`]
  lines.push(a.auth[0] === 'bearer' ? `-H "Authorization: Bearer $ACCESS_TOKEN"` : `-H "X-Api-Key: $API_KEY"`)
  if (body?.kind === 'json') {
    lines.push(`-H 'Content-Type: application/json'`)
    lines.push(`-d ${shq(JSON.stringify(body.json))}`)
  } else if (body?.kind === 'form') {
    for (const r of body.rows) lines.push(`--data-urlencode ${shq(`${r.name}=${r.value}`)}`)
  } else if (body?.kind === 'multipart') {
    for (const p of body.parts) lines.push(`-F ${shq(p.filename !== undefined ? `${p.name}=@${p.filename || 'file'}` : `${p.name}=${p.value ?? ''}`)}`)
  } else if (body?.kind === 'raw') {
    lines.push(`-H ${shq(`Content-Type: ${body.type}`)}`)
    lines.push(`--data-binary ${shq(body.text)}`)
  }
  return lines.join(' \\\n  ')
}

export type Lang = 'curl' | 'js' | 'py'

const pyLiteral = (v: unknown, indent: string) =>
  JSON.stringify(v, null, 4).replace(/\n/g, `\n${indent}`).replace(/\btrue\b/g, 'True').replace(/\bfalse\b/g, 'False').replace(/\bnull\b/g, 'None')

export function codeSample(lang: Lang, a: Api, o: Operation, url: string, base: string, body: BodySpec | null) {
  const bearer = a.auth[0] !== 'apiKey'
  if (lang === 'curl') return curlOf(a, o, base, body)
  if (lang === 'js') {
    const auth = bearer ? '    "Authorization": `Bearer ${process.env.ACCESS_TOKEN}`' : '    "X-Api-Key": process.env.API_KEY'
    const head = auth + (body?.kind === 'json' ? ',\n    "Content-Type": "application/json"' : body?.kind === 'form' ? ',\n    "Content-Type": "application/x-www-form-urlencoded"' : body?.kind === 'raw' ? `,\n    "Content-Type": ${JSON.stringify(body.type)}` : '')
    if (o.stream)
      return `const res = await fetch("${url}", {\n  headers: {\n${head}\n  },\n});\nconst reader = res.body.getReader();\nconst decoder = new TextDecoder();\nfor (;;) {\n  const { done, value } = await reader.read();\n  if (done) break;\n  console.log(decoder.decode(value));\n}`
    let pre = ''
    let payload = ''
    if (body?.kind === 'json') payload = `\n  body: JSON.stringify(${JSON.stringify(body.json, null, 2).replace(/\n/g, '\n  ')}),`
    else if (body?.kind === 'form') payload = `\n  body: new URLSearchParams(${JSON.stringify(body.rows.map((r) => [r.name, r.value]))}),`
    else if (body?.kind === 'raw') payload = `\n  body: ${JSON.stringify(body.text)},`
    else if (body?.kind === 'multipart') {
      pre = 'const form = new FormData();\n' + body.parts.map((p) => (p.filename !== undefined ? `form.append(${JSON.stringify(p.name)}, fileInput.files[0]); // ${p.filename || 'your file'}` : `form.append(${JSON.stringify(p.name)}, ${JSON.stringify(p.value ?? '')});`)).join('\n') + '\n\n'
      payload = '\n  body: form, // the browser sets the multipart boundary'
    }
    return `${pre}const res = await fetch("${url}", {\n  method: "${o.method}",\n  headers: {\n${head}\n  },${payload}\n});\nif (!res.ok) throw new Error(\`HTTP \${res.status}\`);\nconst data = await res.json();`
  }
  const hdr = bearer ? `{"Authorization": f"Bearer {os.environ['ACCESS_TOKEN']}"}` : '{"X-Api-Key": os.environ["API_KEY"]}'
  if (o.stream)
    return `import os, requests\n\nheaders = ${hdr}\nwith requests.get("${url}", headers=headers, stream=True) as r:\n    for line in r.iter_lines():\n        print(line)`
  let extra = ''
  if (body?.kind === 'json') extra = `,\n    json=${pyLiteral(body.json, '    ')}`
  else if (body?.kind === 'form') extra = `,\n    data=${pyLiteral(Object.fromEntries(body.rows.map((r) => [r.name, r.value])), '    ')}`
  else if (body?.kind === 'raw') extra = `,\n    data=${JSON.stringify(body.text)},\n    # Content-Type: ${body.type}`
  else if (body?.kind === 'multipart') {
    const files = body.parts.filter((p) => p.filename !== undefined), text = body.parts.filter((p) => p.filename === undefined)
    extra = `,\n    data=${pyLiteral(Object.fromEntries(text.map((p) => [p.name, p.value ?? ''])), '    ')},\n    files={${files.map((p) => `${JSON.stringify(p.name)}: open(${JSON.stringify(p.filename || 'file.bin')}, "rb")`).join(', ')}}`
  }
  return `import os, requests\n\nr = requests.${o.method.toLowerCase()}(\n    "${url}",\n    headers=${hdr}${extra},\n)\nr.raise_for_status()\nprint(r.json())`
}
