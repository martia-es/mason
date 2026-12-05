import { useEffect, useMemo, useState } from 'react'
import { Card, Select, cx } from '../../components/ui'
import { useGeneratedContract } from '../../data/queries'
import {
  CRUD_OPS, FIELD_TYPES, PATTERNS, emptyGuided, guidedProblems, mergeContracts, newGuidedResource, newPField, toResourceRequest,
  type FieldType, type GuidedForm, type GuidedResource, type PField,
} from '../../domain/patterns'
import LivePreview from './LivePreview'
import SwaggerView from './SwaggerView'
import type { Draft, Endpoint, Model, Param, Reply } from '../../domain/builder'
import type { Method } from '../../domain/types'

function swaggerDraft(contract: string): Draft {
  const spec = JSON.parse(contract) as Record<string, any>
  const schemas = spec.components?.schemas ?? {}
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
      const params: Param[] = (op.parameters ?? []).map((p: any) => ({ in: p.in, name: p.name, type: p.schema?.type ?? 'string', required: !!p.required }))
      const bodySchema = op.requestBody?.content?.['application/json']?.schema
      const body = bodySchema?.$ref?.split('/').at(-1)
      const responses: Reply[] = Object.entries<any>(op.responses ?? {}).map(([status, response]) => {
        const schema = response.content?.['application/json']?.schema
        const item = schema?.type === 'array' ? schema.items : schema
        return { status, desc: response.description ?? '', ...(item?.$ref ? { model: item.$ref.split('/').at(-1), list: schema.type === 'array' } : {}) }
      })
      endpoints.push({ method: method.toUpperCase() as Method, path, summary: op.summary ?? '', tag: op.tags?.[0] ?? '', params, ...(body ? { body } : {}), responses })
    }
  }
  return { title: spec.info?.title ?? '', version: spec.info?.version ?? '', desc: spec.info?.description ?? '', models, endpoints }
}

function FieldsEditor({ label, hint, fields, set }: { label: string; hint: string; fields: PField[]; set: (f: PField[]) => void }) {
  const upd = (i: number, p: Partial<PField>) => set(fields.map((f, j) => (j === i ? { ...f, ...p } : f)))
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div><b>{label}</b> <span className="help">{hint}</span></div>
      {fields.map((f, i) => (
        <div key={i} className="row wrap" style={{ gap: 8 }}>
          <input className="input mono" style={{ width: 170 }} aria-label="Field name" placeholder="fieldName" value={f.name} onChange={(e) => upd(i, { name: e.target.value })} />
          <Select className="input" style={{ width: 120 }} aria-label="Field type" value={f.type} onChange={(e) => upd(i, { type: e.target.value as FieldType })}>{FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
          {f.type === 'enum' && <input className="input mono" style={{ width: 200 }} aria-label="Allowed values" placeholder="a, b, c" value={f.values} onChange={(e) => upd(i, { values: e.target.value })} />}
          <label className="pr-check"><input className="custom-check" type="checkbox" checked={f.required} onChange={(e) => upd(i, { required: e.target.checked })} /> required</label>
          <button type="button" className="btn ghost sm" aria-label="Remove field" onClick={() => set(fields.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div><button type="button" className="btn sec sm" onClick={() => set([...fields, newPField()])}>+ Add field</button></div>
    </div>
  )
}

const useDebounced = <T,>(value: T, ms = 300): T => {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

/** Build a single OpenAPI contract from multiple generated resources. */
export default function Guided({ onReview }: { onReview: (contract: string) => void }) {
  const [form, setForm] = useState<GuidedForm>(emptyGuided)
  const [view, setView] = useState<'findings' | 'openapi' | 'docs'>('findings')
  const set = (p: Partial<GuidedForm>) => setForm((f) => ({ ...f, ...p }))
  const updateResource = (id: string, patch: Partial<GuidedResource>) => set({ resources: form.resources.map((r) => r.id === id ? { ...r, ...patch } : r) })
  const errs = useMemo(() => guidedProblems(form), [form])
  const requests = useMemo(() => form.resources.map((resource) => toResourceRequest(resource, form)), [form])
  const ready = errs.length === 0 && requests.every((request) => request !== undefined)
  const firstRequest = useDebounced(ready ? requests[0] : undefined)
  const secondRequest = useDebounced(ready && requests.length > 1 ? requests[1] : undefined)
  const thirdRequest = useDebounced(ready && requests.length > 2 ? requests[2] : undefined)
  const fourthRequest = useDebounced(ready && requests.length > 3 ? requests[3] : undefined)
  const firstResult = useGeneratedContract(firstRequest)
  const secondResult = useGeneratedContract(secondRequest)
  const thirdResult = useGeneratedContract(thirdRequest)
  const fourthResult = useGeneratedContract(fourthRequest)
  const resultSlots = [firstResult, secondResult, thirdResult, fourthResult]
  const results = resultSlots.slice(0, ready ? requests.length : 0)
  const pending = results.some((result) => result.isPending)
  const serverError = results.find((result) => result.isError)?.error.message ?? ''
  const contract = useMemo(() => {
    if (!results?.length || pending || serverError || results.some((result) => !result.data)) return undefined
    try { return mergeContracts(results.map((result) => JSON.parse(result.data!) as Record<string, unknown>), form.title, form.version, form.desc) }
    catch (error) { return error instanceof Error ? `ERROR: ${error.message}` : 'ERROR: Could not combine resources.' }
  }, [results, pending, serverError, form.title, form.version, form.desc])
  const mergeError = contract?.startsWith('ERROR:') ? contract.slice(7) : ''
  const openapi = mergeError ? undefined : contract

  return (
    <div className="bld-layout">
      <div className="stack bld-builder" style={{ gap: 18 }}>
      <Card title="API details"><div className="b row wrap" style={{ gap: 14, paddingTop: 18, alignItems: 'flex-end' }}>
        <label className="f" style={{ flex: 2, minWidth: 220 }}>API name<input className="input" placeholder="Online Store API" value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="f" style={{ width: 120 }}>Version<input className="input mono" value={form.version} onChange={(e) => set({ version: e.target.value })} /></label>
        <label className="f" style={{ flex: 3, minWidth: 240 }}>Description<input className="input" placeholder="Manage products, users and carts" value={form.desc} onChange={(e) => set({ desc: e.target.value })} /></label>
      </div></Card>

      <div className="bld-resource-intro">
        <b>What should this API work with?</b>
        <span>Choose a pattern below. For CRUD, define a resource and the operations callers can perform. For jobs and actions, name the kind of job or entity the endpoint will act on.</span>
      </div>
      {form.resources.map((resource, index) => <ResourceCard key={resource.id} resource={resource} index={index} canRemove={form.resources.length > 1}
        onChange={(patch) => updateResource(resource.id, patch)} onRemove={() => set({ resources: form.resources.filter((r) => r.id !== resource.id) })} />)}
      <div><button type="button" className="btn sec" disabled={form.resources.length >= 4} onClick={() => set({ resources: [...form.resources, newGuidedResource(`resource-${Date.now()}`)] })}>+ Add resource</button><span className="help" style={{ marginLeft: 10 }}>Add another thing this API will manage. Up to 4 resources.</span></div>

      </div>
      <aside className="stack bld-preview" style={{ gap: 14 }}>
          <div className="bld-preview-heading"><b>Live preview</b><span className="help">Updates as you edit the API.</span></div>
          <div className="seg" role="group" aria-label="Preview">
            {([['findings', 'Findings'], ['openapi', 'OpenAPI'], ['docs', 'Documentation']] as const).map(([k, label]) => <button key={k} className={cx(view === k && 'on')} onClick={() => setView(k)}>{label}</button>)}
          </div>
          {openapi && view === 'findings' && <LivePreview contract={openapi} />}
          {openapi && view === 'openapi' && <Card><pre className="mono bld-pre">{openapi}</pre></Card>}
          {openapi && view === 'docs' && <Card className="bld-swagger-card"><SwaggerView draft={swaggerDraft(openapi)} /></Card>}
          {!openapi && <Card><div className="pad muted">{mergeError || serverError || errs[0] || (pending ? 'Generating resource contracts…' : 'Generating…')}</div></Card>}
      </aside>
      <div className="row bld-review">
        <button className="btn pri" disabled={!openapi} onClick={() => openapi && onReview(openapi)}>Review and import</button>
        <span className="help">{mergeError || serverError || errs[0] || 'All resources will be included in one API contract.'}</span>
      </div>
    </div>
  )
}

function ResourceCard({ resource, index, canRemove, onChange, onRemove }: {
  resource: GuidedResource; index: number; canRemove: boolean; onChange: (p: Partial<GuidedResource>) => void; onRemove: () => void
}) {
  return (
    <Card title={`${resource.resource.trim() || `${resource.pattern === 'crud' ? 'Resource' : resource.pattern === 'async_job' ? 'Job' : 'Action'} ${index + 1}`} — ${resource.pattern === 'crud' ? 'Endpoints' : resource.pattern === 'async_job' ? 'Job endpoints' : 'Action endpoint'}`} action={canRemove && <button type="button" className="btn ghost sm" onClick={onRemove}>Remove</button>}>
      <div className="b stack" style={{ gap: 16, paddingTop: 18 }}>
        <div className="bld-patterns" role="radiogroup" aria-label={`API pattern ${index + 1}`}>
          {PATTERNS.map((pattern) => <button type="button" key={pattern.kind} role="radio" aria-checked={resource.pattern === pattern.kind} className={cx('card', resource.pattern === pattern.kind && 'on')} onClick={() => onChange({ pattern: pattern.kind })}>
            <b>{pattern.title}</b><div className="help">{pattern.blurb}</div>
          </button>)}
        </div>
        <div className="row wrap" style={{ gap: 14, alignItems: 'flex-start' }}>
          <label className="f" style={{ flex: 2, minWidth: 200 }}>{resource.pattern === 'crud' ? 'What resource will the API manage?' : resource.pattern === 'async_job' ? 'What kind of job is this?' : 'What entity does this action apply to?'}<input className="input" placeholder={resource.pattern === 'async_job' ? 'Report export' : resource.pattern === 'action' ? 'Order' : 'Products'} value={resource.resource} onChange={(e) => onChange({ resource: e.target.value })} /><span className="help">{resource.pattern === 'crud' ? 'For example, Products or Orders. The selected operations become endpoints for this resource.' : resource.pattern === 'async_job' ? 'For example, Report export. Mason creates endpoints to start the job and check its status.' : 'For example, Order. Mason creates an endpoint for the action you name below.'}</span></label>
          {resource.pattern === 'action' && <label className="f" style={{ flex: 1, minWidth: 140 }}>Action<input className="input" placeholder="cancel" value={resource.verb} onChange={(e) => onChange({ verb: e.target.value })} /></label>}
        </div>
        {resource.pattern === 'crud' ? <>
          <FieldsEditor label="Fields" hint="An id is added for you." fields={resource.fields} set={(fields) => onChange({ fields })} />
          <div className="stack" style={{ gap: 8 }}><div><b>What can callers do?</b> <span className="help">Each selection creates a matching endpoint.</span></div><div className="row wrap" style={{ gap: 14 }}>
            {CRUD_OPS.map((o) => <label key={o.op} className="pr-check"><input className="custom-check" type="checkbox" checked={resource.ops.includes(o.op)} onChange={(e) => onChange({ ops: e.target.checked ? [...resource.ops, o.op] : resource.ops.filter((x) => x !== o.op) })} /> {o.label}</label>)}
          </div></div>
        </> : <>
          <FieldsEditor label="Input" hint={resource.pattern === 'async_job' ? 'What the caller sends to start the job.' : 'What the caller sends with the action. Leave empty for none.'} fields={resource.inputFields} set={(inputFields) => onChange({ inputFields })} />
          <FieldsEditor label="Result" hint={resource.pattern === 'async_job' ? 'What the finished job returns.' : 'What the action returns. Leave empty to answer 204.'} fields={resource.resultFields} set={(resultFields) => onChange({ resultFields })} />
          {resource.pattern === 'async_job' && <label className="pr-check"><input className="custom-check" type="checkbox" checked={resource.cancellable} onChange={(e) => onChange({ cancellable: e.target.checked })} /> The caller can cancel the job</label>}
        </>}
      </div>
    </Card>
  )
}
