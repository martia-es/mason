import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Card, Method as MethodBadge, Select, cx } from '../../components/ui'
import { canGuide, useGeneratedContract } from '../../data/queries'
import {
  CRUD_OPS, FIELD_TYPES, PATTERNS, emptyGuided, guidedProblems, mergeContracts, newGuidedResource, newPField, toResourceRequest,
  type CrudOp, type FieldType, type GuidedForm, type GuidedResource, type PatternKind, type PField,
} from '../../domain/patterns'
import Designer from './Designer'
import LivePreview from './LivePreview'
import SwaggerView from './SwaggerView'
import { toSpec, type Draft, type Endpoint, type Model, type Param, type Reply } from '../../domain/builder'
import type { Method } from '../../domain/types'
import { Button } from '@martia_es/react'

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

function FieldsEditor({ label, hint, fields, set, empty = 'No fields yet.' }: { label: string; hint: string; fields: PField[]; set: (f: PField[]) => void; empty?: string }) {
  const upd = (i: number, p: Partial<PField>) => set(fields.map((f, j) => (j === i ? { ...f, ...p } : f)))
  return (
    <div className="bld-fields">
      <div className="bld-fields-h"><b>{label}</b>{fields.length > 0 && <span className="chip">{fields.length}</span>}<span className="help">{hint}</span></div>
      {fields.length === 0 && <div className="bld-fields-empty">{empty}</div>}
      {fields.map((f, i) => (
        <div key={i} className="bld-field-row">
          <input className="martia-input mono" style={{ width: 170 }} aria-label="Field name" placeholder="fieldName" value={f.name} onChange={(e) => upd(i, { name: e.target.value })} />
          <Select className="input" style={{ width: 120 }} aria-label="Field type" value={f.type} onChange={(e) => upd(i, { type: e.target.value as FieldType })}>{FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
          {f.type === 'enum' && <input className="martia-input mono" style={{ width: 200 }} aria-label="Allowed values" placeholder="a, b, c" value={f.values} onChange={(e) => upd(i, { values: e.target.value })} />}
          <label className="pr-check"><input className="martia-check" type="checkbox" checked={f.required} onChange={(e) => upd(i, { required: e.target.checked })} /> required</label>
          <Button type="button" variant="ghost" size="sm" aria-label="Remove field" onClick={() => set(fields.filter((_, j) => j !== i))}>✕</Button>
        </div>
      ))}
      <div><Button type="button" variant="outline" size="sm" onClick={() => set([...fields, newPField()])}>+ Add field</Button></div>
    </div>
  )
}

const PATTERN_ICON: Record<PatternKind, ReactNode> = {
  crud: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><ellipse cx="10" cy="5" rx="6" ry="2.5" /><path d="M4 5v10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V5M4 10c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5" /></svg>,
  async_job: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.5 2.5" /></svg>,
  custom: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m7 6-4 4 4 4M13 6l4 4-4 4" /></svg>,
  action: <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M11 2.5 4.5 11H10l-1 6.5L15.5 9H10z" /></svg>,
}
const PATTERN_LABEL: Record<PatternKind, string> = { crud: 'CRUD', async_job: 'Async job', action: 'Action', custom: 'Custom' }
/** Without the catalog's generator only hand-written requests are possible. */
const availablePatterns = () => canGuide() ? PATTERNS : PATTERNS.filter((p) => p.kind === 'custom')
const defaultPattern = (): PatternKind => canGuide() ? 'crud' : 'custom'
const CRUD_METHOD: Record<CrudOp, { m: string; path: string }> = {
  list: { m: 'GET', path: '/' }, get: { m: 'GET', path: '/{id}' }, create: { m: 'POST', path: '/' }, update: { m: 'PUT', path: '/{id}' }, delete: { m: 'DELETE', path: '/{id}' },
}

function Step({ n, title, hint }: { n: number | string; title: string; hint?: string }) {
  return <div className="bld-step"><span className="bld-step-n">{n}</span><div><b>{title}</b>{hint && <span className="help">{hint}</span>}</div></div>
}

const useDebounced = <T,>(value: T, ms = 300): T => {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

/** Build a single OpenAPI contract from multiple generated resources. */
export default function Guided({ onReview }: { onReview: (contract: string) => void }) {
  const [form, setForm] = useState<GuidedForm>(() => emptyGuided(defaultPattern()))
  const [view, setView] = useState<'findings' | 'openapi' | 'docs'>('findings')
  const set = (p: Partial<GuidedForm>) => setForm((f) => ({ ...f, ...p }))
  const updateResource = (id: string, patch: Partial<GuidedResource>) => set({ resources: form.resources.map((r) => r.id === id ? { ...r, ...patch } : r) })
  const errs = useMemo(() => guidedProblems(form), [form])
  const requests = useMemo(() => form.resources.map((resource) => toResourceRequest(resource, form)), [form])
  const ready = errs.length === 0 && requests.every((request, i) => request !== undefined || form.resources[i].pattern === 'custom')
  // Generated resources go through the catalog; custom ones are built here from their requests.
  const slot = (i: number) => (ready && form.resources[i]?.pattern !== 'custom' ? requests[i] : undefined)
  const firstResult = useGeneratedContract(useDebounced(slot(0)))
  const secondResult = useGeneratedContract(useDebounced(slot(1)))
  const thirdResult = useGeneratedContract(useDebounced(slot(2)))
  const fourthResult = useGeneratedContract(useDebounced(slot(3)))
  const resultSlots = [firstResult, secondResult, thirdResult, fourthResult]
  const parts = ready ? form.resources.map((resource, i) => resource.pattern === 'custom'
    ? { data: JSON.stringify(toSpec({ title: form.title, version: form.version, desc: '', models: resource.models, endpoints: resource.endpoints })), pending: false, error: '' }
    : { data: resultSlots[i].data, pending: resultSlots[i].isPending, error: resultSlots[i].isError ? resultSlots[i].error.message : '' }) : []
  const pending = parts.some((part) => part.pending)
  const serverError = parts.find((part) => part.error)?.error ?? ''
  const partsKey = parts.map((part) => part.data ?? '').join('\u0000')
  const contract = useMemo(() => {
    if (!parts.length || pending || serverError || parts.some((part) => !part.data)) return undefined
    try { return mergeContracts(parts.map((part) => JSON.parse(part.data!) as Record<string, unknown>), form.title, form.version, form.desc) }
    catch (error) { return error instanceof Error ? `ERROR: ${error.message}` : 'ERROR: Could not combine resources.' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partsKey, pending, serverError, form.title, form.version, form.desc])
  const mergeError = contract?.startsWith('ERROR:') ? contract.slice(7) : ''
  const openapi = mergeError ? undefined : contract

  return (
    <div className="bld-layout">
      <div className="stack bld-builder" style={{ gap: 18 }}>
      <Step n={1} title="Describe the API" hint="Name and version appear in the catalog and in the generated docs." />
      <Card className="bld-section"><div className="b row wrap" style={{ gap: 14, paddingTop: 20, alignItems: 'flex-end' }}>
        <label className="f" style={{ flex: 2, minWidth: 220 }}>API name<input className="martia-input" placeholder="Shipping Labels" value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
        <label className="f" style={{ width: 120 }}>Version<input className="martia-input mono" value={form.version} onChange={(e) => set({ version: e.target.value })} /></label>
        <label className="f" style={{ flex: 3, minWidth: 240 }}>Description<input className="martia-input" placeholder="Manage products, users and carts" value={form.desc} onChange={(e) => set({ desc: e.target.value })} /></label>
      </div></Card>

      <Step n={2} title="Add what the API works with" hint={canGuide() ? 'Pick a pattern for each part: CRUD, async job, action, or custom requests written by hand.' : 'Describe each request and paste JSON examples to infer its models.'} />
      {form.resources.map((resource, index) => <ResourceCard key={resource.id} resource={resource} index={index} canRemove={form.resources.length > 1}
        onChange={(patch) => updateResource(resource.id, patch)} onRemove={() => set({ resources: form.resources.filter((r) => r.id !== resource.id) })} />)}
      <button type="button" className="bld-add" disabled={form.resources.length >= 4} onClick={() => set({ resources: [...form.resources, newGuidedResource(`resource-${Date.now()}`, defaultPattern())] })}>
        <b>+ Add another resource</b><span className="help">{form.resources.length >= 4 ? 'Maximum of 4 resources reached.' : `${form.resources.length} of 4 used. All resources end up in one API contract.`}</span>
      </button>

      </div>
      <aside className="stack bld-preview" style={{ gap: 14 }}>
          <div className="bld-preview-heading"><Step n={3} title="Check the result" hint="Updates as you edit the API." /></div>
          <div className="seg martia-seg" role="group" aria-label="Preview">
            {([['findings', 'Findings'], ['openapi', 'OpenAPI'], ['docs', 'Documentation']] as const).map(([k, label]) => <button key={k} className={cx('martia-seg__item', view === k && 'on')} onClick={() => setView(k)}>{label}</button>)}
          </div>
          {openapi && view === 'findings' && <LivePreview contract={openapi} />}
          {openapi && view === 'openapi' && <Card><pre className="mono bld-pre">{openapi}</pre></Card>}
          {openapi && view === 'docs' && <Card className="bld-swagger-card"><SwaggerView draft={swaggerDraft(openapi)} /></Card>}
          {!openapi && <Card className={cx('bld-empty', (mergeError || serverError) && 'bad')}>{mergeError || serverError || errs[0] || (pending ? 'Generating resource contracts…' : 'Generating…')}</Card>}
      </aside>
      <div className="row bld-review">
        <Button  disabled={!openapi} onClick={() => openapi && onReview(openapi)}>Review and import</Button>
        <span className="help">{mergeError || serverError || errs[0] || 'All resources will be included in one API contract.'}</span>
      </div>
    </div>
  )
}

function ResourceCard({ resource, index, canRemove, onChange, onRemove }: {
  resource: GuidedResource; index: number; canRemove: boolean; onChange: (p: Partial<GuidedResource>) => void; onRemove: () => void
}) {
  const kind = resource.pattern
  const name = (kind !== 'custom' && resource.resource.trim()) || `${kind === 'crud' ? 'Resource' : kind === 'async_job' ? 'Job' : kind === 'action' ? 'Action' : 'Requests'} ${index + 1}`
  const title = (
    <span className="bld-res-title">
      <span className="bld-res-name">{name}</span>
      <span className="bld-res-kind">{PATTERN_LABEL[kind]}</span>
    </span>
  )
  return (
    <Card className="bld-res" title={title} action={canRemove && <Button type="button" variant="ghost" size="sm" onClick={onRemove}>Remove</Button>}>
      <div className="b stack" style={{ gap: 18, paddingTop: 4 }}>
        {availablePatterns().length > 1 && <div className="bld-sub">
          <div className="bld-sub-h"><b>Pattern</b><span className="help">How callers interact with it.</span></div>
          <div className="bld-patterns" role="radiogroup" aria-label={`API pattern ${index + 1}`}>
            {availablePatterns().map((pattern) => <button type="button" key={pattern.kind} role="radio" aria-checked={kind === pattern.kind} className={cx('card martia-card martia-card--flush', kind === pattern.kind && 'on')} onClick={() => onChange({ pattern: pattern.kind })}>
              <span className="bld-pattern-icon">{PATTERN_ICON[pattern.kind]}</span>
              <b>{pattern.title}</b><div className="help">{pattern.blurb}</div>
            </button>)}
          </div>
          <p className="bld-basis"><b>Based on</b> {PATTERNS.find((p) => p.kind === kind)?.basis}{kind !== 'custom' && <> Errors use Mason's {'{code, message}'} schema.</>}</p>
        </div>}
        {kind === 'custom' ? <div className="bld-sub"><Designer draft={{ title: '', version: '', desc: '', models: resource.models, endpoints: resource.endpoints }} setDraft={(d) => onChange({ models: d.models, endpoints: d.endpoints })} /></div> : <>
        <div className="bld-sub">
          <div className="row wrap" style={{ gap: 14, alignItems: 'flex-start' }}>
            <label className="f" style={{ flex: 2, minWidth: 200 }}>{kind === 'crud' ? 'What resource will the API manage?' : kind === 'async_job' ? 'What kind of job is this?' : 'What entity does this action apply to?'}<input className="martia-input" placeholder={kind === 'async_job' ? 'Report export' : kind === 'action' ? 'Order' : 'Products'} value={resource.resource} onChange={(e) => onChange({ resource: e.target.value })} /><span className="help">{kind === 'crud' ? 'For example, Products or Orders. The selected operations become endpoints for this resource.' : kind === 'async_job' ? 'For example, Report export. Mason creates endpoints to start the job and check its status.' : 'For example, Order. Mason creates an endpoint for the action you name below.'}</span></label>
            {kind === 'action' && <label className="f" style={{ flex: 1, minWidth: 140 }}>Action<input className="martia-input" placeholder="cancel" value={resource.verb} onChange={(e) => onChange({ verb: e.target.value })} /></label>}
          </div>
        </div>
        {kind === 'crud' ? <>
          <div className="bld-sub"><FieldsEditor label="Fields" hint="An id is added for you." empty="Only the id for now. Add the data this resource holds, like name or price." fields={resource.fields} set={(fields) => onChange({ fields })} /></div>
          <div className="bld-sub">
            <div className="bld-sub-h"><b>What can callers do?</b><span className="help">Each selection creates a matching endpoint.</span></div>
            <div className="bld-ops">
              {CRUD_OPS.map((o) => { const on = resource.ops.includes(o.op); return (
                <label key={o.op} className={cx('bld-op', on && 'on')}>
                  <input className="martia-check" type="checkbox" checked={on} onChange={(e) => onChange({ ops: e.target.checked ? [...resource.ops, o.op] : resource.ops.filter((x) => x !== o.op) })} />
                  <MethodBadge m={CRUD_METHOD[o.op].m} /><span className="bld-op-l">{o.label}</span>
                </label>
              ) })}
            </div>
          </div>
        </> : <>
          <div className="bld-sub"><FieldsEditor label="Input" hint={kind === 'async_job' ? 'What the caller sends to start the job.' : 'What the caller sends with the action. Leave empty for none.'} empty={kind === 'async_job' ? 'No input: the job starts with an empty body.' : 'No input: the action takes no body.'} fields={resource.inputFields} set={(inputFields) => onChange({ inputFields })} /></div>
          <div className="bld-sub"><FieldsEditor label="Result" hint={kind === 'async_job' ? 'What the finished job returns.' : 'What the action returns. Leave empty to answer 204.'} empty={kind === 'async_job' ? 'No result fields yet.' : 'No result: the action answers 204 No Content.'} fields={resource.resultFields} set={(resultFields) => onChange({ resultFields })} />
            {kind === 'async_job' && <label className="pr-check" style={{ marginTop: 10 }}><input className="martia-check" type="checkbox" checked={resource.cancellable} onChange={(e) => onChange({ cancellable: e.target.checked })} /> The caller can cancel the job</label>}
          </div>
        </>}
        </>}
      </div>
    </Card>
  )
}
