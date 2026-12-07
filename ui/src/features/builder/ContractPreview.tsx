import { useMemo, useState, type ReactNode } from 'react'
import { Banner, Card, CodeBlock, DataTable, MethodBadge, Segmented } from '@martia_es/react'
import { type Draft, type Endpoint, type Model, type Param, type Reply } from '../../domain/builder'
import { deref, parseDoc } from '../../domain/contractEdit'
import { parseSpec } from '../../domain/openapi'
import type { Method } from '../../domain/types'
import SwaggerView from './SwaggerView'

function swaggerDraft(spec: Record<string, any>): Draft {
  const schemas = spec.components?.schemas ?? {}
  const resolve = (node: unknown): any => deref(spec, node).node ?? {}
  const models: Model[] = Object.entries<any>(schemas).map(([name, schema]) => ({
    name,
    fields: Object.entries<any>(schema.properties ?? {}).map(([fieldName, field]) => {
      const item = field.type === 'array' ? field.items ?? {} : field
      const ref = item.$ref?.split('/').at(-1)
      return { name: fieldName, type: ref ? 'ref' : (item.type === 'integer' || item.type === 'number' || item.type === 'boolean' ? item.type : 'string'), ...(ref ? { ref } : {}), list: field.type === 'array', required: (schema.required ?? []).includes(fieldName) }
    }),
  }))
  const endpoints: Endpoint[] = []
  for (const [path, pathItem] of Object.entries<any>(spec.paths ?? {})) {
    for (const method of ['get', 'put', 'post', 'delete', 'patch', 'head', 'options']) {
      const op = pathItem[method]
      if (!op) continue
      const params: Param[] = [...(pathItem.parameters ?? []), ...(op.parameters ?? [])].map(resolve).map((p: any) => ({ in: p.in, name: p.name, type: p.schema?.type ?? 'string', required: !!p.required }))
      const bodySchema = resolve(op.requestBody).content?.['application/json']?.schema
      const body = bodySchema?.$ref?.split('/').at(-1)
      const responses: Reply[] = Object.entries<any>(op.responses ?? {}).map(([status, raw]) => {
        const response = resolve(raw)
        const schema = response.content?.['application/json']?.schema
        const item = schema?.type === 'array' ? schema.items : schema
        return { status, desc: response.description ?? '', ...(item?.$ref ? { model: item.$ref.split('/').at(-1), list: schema.type === 'array' } : {}) }
      })
      endpoints.push({ method: method.toUpperCase() as Method, path, summary: op.summary ?? '', tag: op.tags?.[0] ?? '', params, ...(body ? { body } : {}), responses })
    }
  }
  return { title: spec.info?.title ?? '', version: spec.info?.version ?? '', desc: spec.info?.description ?? '', models, endpoints }
}

/** A contract as its operations, its text and its documentation. */
export default function ContractPreview({ openapi, before, after, empty }: { openapi?: string; before?: ReactNode; after?: ReactNode; empty?: ReactNode }) {
  const [view, setView] = useState<'operations' | 'openapi' | 'docs'>('operations')
  const parsed = useMemo(() => parseSpec(openapi ?? ''), [openapi])
  const json = openapi?.trim().startsWith('{')
  const docs = useMemo(() => {
    const spec = openapi ? parseDoc(openapi) : undefined
    if (!spec) return undefined
    try { return swaggerDraft(spec) } catch { return undefined }
  }, [openapi])
  return (
    <>
      <Segmented aria-label="Preview" fullWidth value={view} onChange={setView}
        options={[{ value: 'operations', label: 'Operations' }, { value: 'openapi', label: 'OpenAPI' }, { value: 'docs', label: 'Documentation' }]} />
      <div className="stack bld-preview-content" style={{ gap: 14 }}>
        {before}
        {openapi && view === 'operations' && <DataTable caption="Operations" density="compact" rows={parsed.ops} getRowId={(op) => `${op.method} ${op.path}`}
          columns={[
            { key: 'method', header: 'Method', render: (op) => <MethodBadge method={op.method} size="sm" /> },
            { key: 'path', header: 'Path', render: (op) => <span className="martia-mono">{op.path}</span> },
            { key: 'summary', header: 'Summary', render: (op) => op.summary || 'No summary' },
          ]} />}
        {openapi && view === 'openapi' && <CodeBlock code={openapi} lang={json ? 'json' : 'yaml'} title="OpenAPI contract" wrap />}
        {openapi && view === 'docs' && (docs ? <Card flush className="bld-swagger-card"><SwaggerView draft={docs} /></Card> : <Banner tone="info">Use Operations or OpenAPI to review this contract. The documentation preview requires a valid contract.</Banner>)}
        {!openapi && empty}
        {after}
      </div>
    </>
  )
}
