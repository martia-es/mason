import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Card, Select, cx } from '../../components/ui'
import { canGuide, useFetchContract, useGeneratedContract } from '../../data/queries'
import {
  CRUD_OPS, FIELD_TYPES, PATTERNS, emptyGuided, guidedProblems, mergeContracts, newGuidedResource, newPField, toResourceRequest,
  type CrudOp, type FieldType, type GuidedForm, type GuidedResource, type PatternKind, type PField,
} from '../../domain/patterns'
import Designer from './Designer'
import { useContractImport } from '../useContractImport'
import { SAMPLE, parseSpec, slugify, upgradeTo31 } from '../../domain/openapi'
import ContractPreview from './ContractPreview'
import { toSpec } from '../../domain/builder'
import { Badge, Banner, Button, Card as MartiaCard, Dropzone, Field, Input, MethodBadge, Segmented, SelectMenu, Textarea } from '@martia_es/react'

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
export const defaultPattern = (): PatternKind => canGuide() ? 'crud' : 'custom'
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
type ContractSource = 'design' | 'file' | 'url' | 'paste'
type ImportedSource = Exclude<ContractSource, 'design'>
interface ImportedContract { text: string; name?: string; sourceUrl?: string }

export default function Guided({ initialSource = 'design' }: { initialSource?: ContractSource }) {
  const [source, setSource] = useState<ContractSource>(initialSource)
  const [imports, setImports] = useState<Record<ImportedSource, ImportedContract>>({ file: { text: '' }, url: { text: '' }, paste: { text: '' } })
  const [url, setUrl] = useState('')
  const [sourceErr, setSourceErr] = useState('')
  const fetchUrl = useFetchContract()
  const sourceRequest = useRef(0)
  const isDesign = source === 'design'
  const imported = isDesign ? undefined : imports[source]
  const setImported = (key: ImportedSource, value: ImportedContract) => {
    setImports((previous) => ({ ...previous, [key]: value }))
    setSourceErr('')
  }
  const loadFile = async (file?: File) => {
    if (!file) return
    const request = ++sourceRequest.current
    setImported('file', { text: '' })
    if (file.size > 2e6) { setSourceErr('That file is over 2 MB. Choose a smaller contract.'); return }
    try {
      const text = await file.text()
      if (request === sourceRequest.current) setImported('file', { text, name: file.name })
    } catch { if (request === sourceRequest.current) setSourceErr('Could not read this file. Choose it again.') }
  }
  const loadUrl = () => {
    if (!url.trim() || fetchUrl.isPending) return
    const request = ++sourceRequest.current
    setImported('url', { text: '' })
    fetchUrl.mutate(url.trim(), {
      onSuccess: (result) => { if (request === sourceRequest.current) setImported('url', { text: result.text, sourceUrl: result.sourceUrl }) },
      onError: (error) => { if (request === sourceRequest.current) setSourceErr(error.message) },
    })
  }
  const [form, setForm] = useState<GuidedForm>(() => emptyGuided(defaultPattern()))
  const [slugInput, setSlugInput] = useState<string | null>(null)
  const [ownerPick, setOwnerPick] = useState('')
  const set = (p: Partial<GuidedForm>) => setForm((f) => ({ ...f, ...p }))
  const updateResource = (id: string, patch: Partial<GuidedResource>) => set({ resources: form.resources.map((r) => r.id === id ? { ...r, ...patch } : r) })
  const errs = useMemo(() => guidedProblems(form), [form])
  const requests = useMemo(() => form.resources.map((resource) => toResourceRequest(resource, form)), [form])
  const ready = errs.length === 0 && requests.every((request, i) => request !== undefined || form.resources[i].pattern === 'custom')
  // Generated resources go through the catalog; custom ones are built here from their requests.
  const slot = (i: number) => (isDesign && ready && form.resources[i]?.pattern !== 'custom' ? requests[i] : undefined)
  const debouncedRequests = [useDebounced(slot(0)), useDebounced(slot(1)), useDebounced(slot(2)), useDebounced(slot(3))]
  const firstResult = useGeneratedContract(debouncedRequests[0])
  const secondResult = useGeneratedContract(debouncedRequests[1])
  const thirdResult = useGeneratedContract(debouncedRequests[2])
  const fourthResult = useGeneratedContract(debouncedRequests[3])
  const resultSlots = [firstResult, secondResult, thirdResult, fourthResult]
  const parts = ready ? form.resources.map((resource, i) => resource.pattern === 'custom'
    ? { data: JSON.stringify(toSpec({ title: form.title, version: form.version, desc: '', models: resource.models, endpoints: resource.endpoints })), pending: false, error: '' }
    : { data: resultSlots[i].data, pending: resultSlots[i].isPending, error: resultSlots[i].isError ? resultSlots[i].error.message : '' }) : []
  const pending = parts.some((part) => part.pending) || form.resources.some((resource, i) => resource.pattern !== 'custom' &&
    (resultSlots[i].isPlaceholderData || JSON.stringify(slot(i)) !== JSON.stringify(debouncedRequests[i])))
  const serverError = parts.find((part) => part.error)?.error ?? ''
  const partsKey = parts.map((part) => part.data ?? '').join('\u0000')
  const contract = useMemo(() => {
    if (!parts.length || pending || serverError || parts.some((part) => !part.data)) return undefined
    try { return mergeContracts(parts.map((part) => JSON.parse(part.data!) as Record<string, unknown>), form.title, form.version, form.desc) }
    catch (error) { return error instanceof Error ? `ERROR: ${error.message}` : 'ERROR: Could not combine resources.' }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partsKey, pending, serverError, form.title, form.version, form.desc])
  const mergeError = contract?.startsWith('ERROR:') ? contract.slice(7) : ''
  const openapi = isDesign ? (mergeError ? undefined : contract) : imported?.text || undefined
  const importedSpec = useMemo(() => parseSpec(imported?.text ?? ''), [imported?.text])
  const title = isDesign ? form.title : importedSpec.title ?? ''
  const draft = useContractImport(openapi ?? '', slugInput ?? slugify(title), ownerPick, imported?.sourceUrl)
  const slug = slugInput ?? slugify(title)
  const problem = isDesign ? mergeError || serverError || errs[0] : sourceErr
  return (
    <div className="stack" style={{ gap: 18 }}>
      <div style={{ maxWidth: '100%', overflowX: 'auto' }}>
        <Segmented aria-label="Contract source" value={source} onChange={(next) => { setSource(next); setSourceErr(''); sourceRequest.current++; draft.setServerErr('') }}
          options={[{ value: 'design', label: 'Design' }, { value: 'file', label: 'Upload a file' }, { value: 'url', label: 'From URL' }, { value: 'paste', label: 'Paste text' }]} />
      </div>
      <div className="bld-layout">
      <div className="stack bld-builder" style={{ gap: 18 }}>
      {!isDesign && <MartiaCard>
        <div className="stack" style={{ gap: 14 }}>
          {source === 'file' && <>
            <Dropzone title="Drop a contract here" hint="OpenAPI 3.1 · YAML or JSON · up to 2 MB" accept=".yaml,.yml,.json" fileName={imported?.name} onFiles={(files) => { void loadFile(files[0]) }} />
            {imported?.name && <Button variant="ghost" size="sm" onClick={() => { sourceRequest.current++; setImported('file', { text: '' }) }}>Remove file</Button>}
          </>}
          {source === 'url' && <>
            <Field label="Contract URL" help="Link to an OpenAPI contract or its documentation page. Fetch it to preview before saving.">
              <Input type="url" value={url} placeholder="https://example.com/openapi.json" autoComplete="off" onChange={(e) => { setUrl(e.target.value); sourceRequest.current++; setImported('url', { text: '' }) }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); loadUrl() } }} />
            </Field>
            <div><Button variant="outline" disabled={!url.trim() || fetchUrl.isPending} onClick={loadUrl}>{fetchUrl.isPending ? 'Fetching…' : 'Fetch'}</Button></div>
            {imported?.sourceUrl && <span className="help">{imported.sourceUrl}</span>}
          </>}
          {source === 'paste' && <Field label="OpenAPI contract" help="Paste an OpenAPI 3.1 contract in YAML or JSON.">
            <Textarea className="martia-mono" rows={12} spellCheck={false} placeholder={'openapi: 3.1.0\ninfo:\n  title: …'} value={imports.paste.text} onChange={(e) => setImported('paste', { text: e.target.value })} />
          </Field>}
          {!imported?.text && <div><Button variant="ghost" size="sm" onClick={() => { setSource('paste'); setImported('paste', { text: SAMPLE }) }}>Try a sample contract</Button></div>}
          {sourceErr && <Banner tone="err">{sourceErr}</Banner>}
        </div>
      </MartiaCard>}
      <Step n={1} title={isDesign ? 'Describe the API' : 'API details'} hint={isDesign ? 'Name and version appear in the catalog and in the generated docs.' : 'Name, version and description come from the contract. Choose its slug and owner here.'} />
      <MartiaCard>
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 100px', gap: 14 }}>
            <Field label="API name"><Input placeholder="Shipping Labels" readOnly={!isDesign} value={title} onChange={(e) => set({ title: e.target.value })} /></Field>
            <Field label="Version"><Input className="martia-mono" readOnly={!isDesign} value={isDesign ? form.version : importedSpec.version ?? ''} onChange={(e) => set({ version: e.target.value })} /></Field>
          </div>
          <Field label="Description"><Input placeholder="Manage products, users and carts" readOnly={!isDesign} value={isDesign ? form.desc : importedSpec.desc ?? ''} onChange={(e) => set({ desc: e.target.value })} /></Field>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 14 }}>
            <Field label="Slug" help={draft.st.ex ? `Already exists: this adds a version to ${draft.st.ex.name}.` : 'Lowercase letters, numbers and dashes. It can’t change later.'}>
              <Input className="martia-mono" value={slug} onChange={(e) => setSlugInput(e.target.value)} placeholder="shipping-labels" autoComplete="off" />
            </Field>
            <Field label="Owner team" help={draft.st.ex ? 'Kept from the existing API.' : draft.noTeam ? <>You are not on any team yet. <Link to="/teams">Create one in Teams</Link>, or ask an owner to add you.</> : 'This team owns the API and sets its design policy.'}>
              <SelectMenu aria-label="Owner team" disabled={!!draft.st.ex || !draft.choices.length} value={draft.st.ex ? draft.st.ex.owner : draft.owner} onChange={setOwnerPick}
                options={draft.choices.map((t) => ({ value: t.slug, label: `${t.name} · ${t.slug}` }))} />
            </Field>
          </div>
        </div>
      </MartiaCard>

      {isDesign && <>
      <Step n={2} title="Add what the API works with" hint={canGuide() ? 'Pick a pattern for each part: CRUD, async job, action, or custom requests written by hand.' : 'Describe each request and paste JSON examples to infer its models.'} />
      {form.resources.map((resource, index) => <ResourceCard key={resource.id} resource={resource} index={index} canRemove={form.resources.length > 1}
        onChange={(patch) => updateResource(resource.id, patch)} onRemove={() => set({ resources: form.resources.filter((r) => r.id !== resource.id) })} />)}
      <button type="button" className="bld-add" disabled={form.resources.length >= 4} onClick={() => set({ resources: [...form.resources, newGuidedResource(`resource-${Date.now()}`, defaultPattern())] })}>
        <b>+ Add another resource</b><span className="help">{form.resources.length >= 4 ? 'Maximum of 4 resources reached.' : `${form.resources.length} of 4 used. All resources end up in one API contract.`}</span>
      </button>
      </>}

      </div>
      <aside className="stack bld-preview" style={{ gap: 14 }}>
          <div className="bld-preview-heading"><Step n={isDesign ? 3 : 2} title="Check the result" hint="Updates as you edit the API." /></div>
          <ContractPreview openapi={openapi}
            before={<>
              {draft.serverErr && <Banner tone="err" title="The service refused this contract. Nothing was created.">{draft.serverErr}</Banner>}
              {openapi && draft.st.errs.length > 0 && <Banner tone="err">
                {draft.st.errs.map(([rule, message]) => <p key={rule}>{message}</p>)}
                {!isDesign && draft.st.sp.ver && draft.st.errs.some(([rule]) => rule === 'openapi') && <>
                  <Button variant="outline" size="sm" onClick={() => setImported(source as ImportedSource, { ...imported, text: upgradeTo31(openapi) })}>Convert to 3.1</Button>
                  <p>Only changes the version number. Syntax specific to 3.0 may still need fixing.</p>
                </>}
              </Banner>}
            </>}
            empty={<Banner tone={isDesign && (mergeError || serverError) ? 'err' : 'info'}>{isDesign ? problem || (pending ? 'Generating resource contracts…' : 'Generating…') : 'Add a contract to see its operations and checks here.'}</Banner>}
            after={openapi && draft.st.fs.length > 0 && <Banner tone="warn" title="Design findings">
              {draft.st.fs.map(([rule, message], i) => <p key={i}><Badge tone="warn" size="sm" className="martia-mono">{rule}</Badge> {message}</p>)}
            </Banner>} />
          <div className="row bld-review">
            <Button disabled={!openapi || !draft.ok} onClick={() => draft.submit()}>{draft.pending ? 'Creating…' : 'Create draft'}</Button>
            <span className="help">{draft.noTeam ? 'Pick an owner team to continue.' : 'Creates a draft. Publish it when it is ready for consumers.'}</span>
          </div>
      </aside>
      </div>
    </div>
  )
}

export function ResourceCard({ resource, index, canRemove, onChange, onRemove }: {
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
                  <MethodBadge method={CRUD_METHOD[o.op].m} /><span className="bld-op-l">{o.label}</span>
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
