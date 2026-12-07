import { useState } from 'react'
import { Method as MethodTag, Select, cx } from '../../components/ui'
import { PRIMS, inferModels, newEndpoint, newField, pathParams, type Draft, type Endpoint, type Field, type Model, type Param, type Prim } from '../../domain/builder'
import type { Method } from '../../domain/types'
import { Button } from '@martia_es/react'

const METHODS: Method[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
type Tab = 'params' | 'body' | 'responses'
/** What the right-hand pane is editing: a request or a model, by position in the draft. */
type View = { k: 'req' | 'model'; i: number }

export function ParamsEditor({ e, set }: { e: Endpoint; set: (p: Param[]) => void }) {
  const implied = pathParams(e.path)
  const upd = (i: number, p: Partial<Param>) => set(e.params.map((x, j) => (j === i ? { ...x, ...p } : x)))
  return (
    <div className="stack" style={{ gap: 10 }}>
      <span className="help">Query and header parameters. Path parameters like <span className="mono">{'{id}'}</span> are detected from the URL.</span>
      {(implied.length > 0 || e.params.some((p) => p.in !== 'path')) && (
        <div className="pr-grid pr-params">
          <span className="pr-h">In</span><span className="pr-h">Name</span><span className="pr-h">Type</span><span className="pr-h">Required</span><span />
          {implied.map((n) => (
            <div key={n} className="pr-row">
              <span className="chip mono">path</span><span className="mono ell">{n}</span><span className="faint">string</span><span className="faint">always</span><span />
            </div>
          ))}
          {e.params.map((p, i) => p.in === 'path' ? null : (
            <div key={i} className="pr-row">
              <Select className="input" aria-label="Parameter location" value={p.in} onChange={(ev) => upd(i, { in: ev.target.value as Param['in'] })}><option value="query">query</option><option value="header">header</option></Select>
              <input className="martia-input mono" aria-label="Parameter name" placeholder="name" value={p.name} onChange={(ev) => upd(i, { name: ev.target.value })} />
              <Select className="input" aria-label="Parameter type" value={p.type} onChange={(ev) => upd(i, { type: ev.target.value as Prim })}>{PRIMS.map((t) => <option key={t}>{t}</option>)}</Select>
              <label className="pr-check"><input className="martia-check" type="checkbox" checked={p.required} onChange={(ev) => upd(i, { required: ev.target.checked })} /></label>
              <Button variant="ghost" size="sm" aria-label="Remove parameter" onClick={() => set(e.params.filter((_, j) => j !== i))}>✕</Button>
            </div>
          ))}
        </div>
      )}
      <div><Button variant="outline" size="sm" onClick={() => set([...e.params, { in: 'query', name: '', type: 'string', required: false }])}>+ Add parameter</Button></div>
    </div>
  )
}

/** Paste a JSON example and Mason derives the schema from it. */
function Example({ label, onApply }: { label: string; onApply: (v: unknown) => void }) {
  const [text, setText] = useState('')
  let err = ''
  let parsed: unknown
  if (text.trim()) try { parsed = JSON.parse(text) } catch (x) { err = (x as Error).message.slice(0, 80) }
  const usable = !!text.trim() && !err && typeof parsed === 'object' && parsed !== null
  return (
    <div className="stack" style={{ gap: 8 }}>
      <textarea className={cx('martia-textarea mono', err && 'bad')} rows={9} spellCheck={false} placeholder={'{\n  "id": "lbl_123",\n  "weight": 1.5,\n  "tags": ["fragile"]\n}'} value={text} onChange={(ev) => setText(ev.target.value)} />
      <div className="row"><Button variant="outline" size="sm" disabled={!usable} onClick={() => { onApply(parsed); setText('') }}>{label}</Button><span className="help">{err ? `Not valid JSON: ${err}` : 'Types, nested objects and lists are inferred. Edit them later under Models.'}</span></div>
    </div>
  )
}

const typeKey = (f: Field) => (f.type === 'ref' ? `ref:${f.ref ?? ''}` : f.type)

export function ModelCard({ m, models, set, remove }: { m: Model; models: Model[]; set: (m: Model, oldName: string) => void; remove: () => void }) {
  const upd = (i: number, p: Partial<Field>) => set({ ...m, fields: m.fields.map((f, j) => (j === i ? { ...f, ...p } : f)) }, m.name)
  return (
    <section className="card martia-card martia-card--flush">
      <div className="h"><input className="martia-input mono" style={{ maxWidth: 260, fontWeight: 600 }} aria-label="Model name" value={m.name} onChange={(e) => set({ ...m, name: e.target.value.replace(/[^A-Za-z0-9_]/g, '') }, m.name)} /><span className="sp" /><Button variant="ghost" size="sm" onClick={remove}>Delete model</Button></div>
      <div className="b stack" style={{ gap: 8 }}>
        {m.fields.map((f, i) => (
          <div key={i} className="row">
            <input className="martia-input mono" aria-label="Field name" placeholder="fieldName" value={f.name} onChange={(e) => upd(i, { name: e.target.value })} />
            <Select className="input" style={{ width: 170 }} aria-label="Field type" value={typeKey(f)} onChange={(e) => { const v = e.target.value; upd(i, v.startsWith('ref:') ? { type: 'ref', ref: v.slice(4) } : { type: v as Field['type'], ref: undefined }) }}>
              <optgroup label="Basic">{PRIMS.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
              {models.filter((x) => x.name !== m.name).length > 0 && <optgroup label="Another model">{models.filter((x) => x.name !== m.name).map((x) => <option key={x.name} value={`ref:${x.name}`}>{x.name}</option>)}</optgroup>}
            </Select>
            <label className="row help" style={{ gap: 6 }}><input className="martia-check" type="checkbox" checked={f.list} onChange={(e) => upd(i, { list: e.target.checked })} />list</label>
            <label className="row help" style={{ gap: 6 }}><input className="martia-check" type="checkbox" checked={f.required} onChange={(e) => upd(i, { required: e.target.checked })} />required</label>
            <Button variant="ghost" size="sm" aria-label="Remove field" onClick={() => set({ ...m, fields: m.fields.filter((_, j) => j !== i) }, m.name)}>✕</Button>
          </div>
        ))}
        <div><Button variant="outline" size="sm" onClick={() => set({ ...m, fields: [...m.fields, newField()] }, m.name)}>+ Add field</Button></div>
      </div>
    </section>
  )
}


export default function Designer({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const [view, setView] = useState<View>({ k: 'req', i: 0 })
  const [tab, setTab] = useState<Tab>('params')
  const [resp, setResp] = useState(0)
  const sel = view.k === 'req' ? view.i : 0
  const e = view.k === 'req' ? draft.endpoints[sel] : undefined
  const model = view.k === 'model' ? draft.models[view.i] : undefined

  const patch = (p: Partial<Endpoint>) => setDraft({ ...draft, endpoints: draft.endpoints.map((x, i) => (i === sel ? { ...x, ...p } : x)) })
  const addRequest = () => {
    // A fresh request gets a free path, so adding several never reports "GET / is defined twice".
    let path = '/', n = 1
    while (draft.endpoints.some((x) => x.method === 'GET' && x.path === path)) path = `/new-${n++}`
    setDraft({ ...draft, endpoints: [...draft.endpoints, { ...newEndpoint(), path }] }); setView({ k: 'req', i: draft.endpoints.length }); setTab('params'); setResp(0) }
  const removeRequest = (i: number) => { setDraft({ ...draft, endpoints: draft.endpoints.filter((_, j) => j !== i) }); setView({ k: 'req', i: Math.max(0, i - 1) }) }
  const addModel = () => {
    let n = 1
    while (draft.models.some((m) => m.name === `Model${n}`)) n++
    setDraft({ ...draft, models: [...draft.models, { name: `Model${n}`, fields: [newField()] }] })
    setView({ k: 'model', i: draft.models.length })
  }
  // Renaming a model rewrites every reference to it, so the draft never points at a name that is gone.
  const setModel = (m: Model, oldName: string) => {
    const rename = (n?: string) => (n === oldName ? m.name : n)
    setDraft({
      ...draft,
      models: draft.models.map((x) => (x.name === oldName ? m : { ...x, fields: x.fields.map((f) => (f.ref === oldName ? { ...f, ref: m.name } : f)) })),
      endpoints: draft.endpoints.map((x) => ({ ...x, body: rename(x.body), responses: x.responses.map((r) => ({ ...r, model: rename(r.model) })) })),
    })
  }
  const withModels = (value: unknown, name: string) => {
    const r = inferModels(value, name)
    return { r, models: [...draft.models.filter((m) => !r.models.some((n) => n.name === m.name)), ...r.models] }
  }
  const reqName = e ? (e.summary || e.method + e.path).replace(/[^a-zA-Z0-9]+/g, ' ') : ''
  const modelOpts = (<><option value="">none</option>{draft.models.map((m) => <option key={m.name}>{m.name}</option>)}</>)
  const setReply = (j: number, p: Partial<Endpoint['responses'][number]>) => patch({ responses: e!.responses.map((x, k) => (k === j ? { ...x, ...p } : x)) })

  if (!draft.endpoints.length && !draft.models.length) {
    return (
      <div className="card martia-card martia-card--flush"><div className="b stack" style={{ gap: 10, padding: 22 }}>
        <b>Add your first request</b>
        <span className="muted">Pick a method, type the URL, paste an example response. Mason builds the contract for you.</span>
        <div><Button  onClick={addRequest}>+ New request</Button></div>
      </div></div>
    )
  }

  return (
    <div className="bld-req">
      <aside className="card martia-card martia-card--flush bld-list">
        <div className="h">Requests</div>
        {draft.endpoints.map((x, i) => (
          <div key={i} className={cx('bld-item-row', view.k === 'req' && i === sel && 'on')}>
            <button className="bld-item" onClick={() => setView({ k: 'req', i })}><MethodTag m={x.method} /><span className="mono ell">{x.path}</span></button>
            <button className="bld-item-x" aria-label={`Delete request ${i + 1}`} title="Delete request" onClick={() => removeRequest(i)}>✕</button>
          </div>
        ))}
        <div className="pad"><Button variant="outline" size="sm" onClick={addRequest}>+ New request</Button></div>
        <div className="h" style={{ borderTop: '1px solid var(--line)' }}>Models</div>
        {draft.models.map((m, i) => (
          <button key={m.name} className={cx('bld-item', view.k === 'model' && i === view.i && 'on')} onClick={() => setView({ k: 'model', i })}><span className="mono faint">{'{}'}</span><span className="mono ell">{m.name}</span></button>
        ))}
        {draft.models.length === 0 && <div className="pad help" style={{ paddingBottom: 0 }}>None yet. Paste an example in a request and Mason creates them, or add one by hand.</div>}
        <div className="pad"><Button variant="outline" size="sm" onClick={addModel}>+ New model</Button></div>
      </aside>
      {model ? (
        <ModelCard m={model} models={draft.models} set={setModel} remove={() => { setDraft({ ...draft, models: draft.models.filter((x) => x.name !== model.name) }); setView({ k: 'req', i: 0 }) }} />
      ) : !e ? (
        <div className="card martia-card martia-card--flush"><div className="b stack" style={{ gap: 10, padding: 22 }}><b>Describe your first request</b><span className="muted">Pick a method, type the URL, paste an example response. Mason builds the contract for you.</span><div><Button  onClick={addRequest}>+ New request</Button></div></div></div>
      ) : (
        <div className="card martia-card martia-card--flush"><div className="b stack" style={{ gap: 18, paddingTop: 22 }}>
          <div className="row bld-method-row">
            <Select className="input mono" style={{ width: 110, fontWeight: 600 }} aria-label="Method" value={e.method} onChange={(ev) => patch({ method: ev.target.value as Method })}>{METHODS.map((m) => <option key={m}>{m}</option>)}</Select>
            <input className="martia-input mono" style={{ flex: 1 }} aria-label="Path" placeholder="/labels/{id}" value={e.path} onChange={(ev) => patch({ path: ev.target.value })} />
            <Button variant="ghost" size="sm" style={{ flex: 'none' }} onClick={() => removeRequest(sel)}>Delete</Button>
          </div>
          <div className="row">
            <input className="martia-input" aria-label="Summary" placeholder="What does it do? e.g. Create a label" value={e.summary} onChange={(ev) => patch({ summary: ev.target.value })} />
            <input className="martia-input" style={{ width: 180 }} aria-label="Tag" placeholder="tag (optional)" value={e.tag} onChange={(ev) => patch({ tag: ev.target.value })} />
          </div>
          <div className="tabs martia-tabs martia-tabs--underline">{([
            ['params', 'params', e.params.filter((x) => x.in !== 'path').length + pathParams(e.path).length],
            ['body', 'body', e.body ? 1 : 0],
            ['responses', 'responses', e.responses.length],
          ] as [Tab, string, number][]).map(([t, l, n]) => <button key={t} aria-pressed={tab === t} className={cx('tab martia-tab', tab === t && 'on')} onClick={() => setTab(t)}>{l}{n > 0 && <em aria-hidden>{n}</em>}</button>)}</div>
          {tab === 'params' && <ParamsEditor e={e} set={(params) => patch({ params })} />}
          {tab === 'body' && (
            <div className="stack" style={{ gap: 14 }}>
              <label className="f" style={{ maxWidth: 320 }}>Request body model<Select className="input" aria-label="Request body model" value={e.body ?? ''} onChange={(ev) => patch({ body: ev.target.value || undefined })}>{modelOpts}</Select></label>
              <span className="help">Pick an existing model, or paste an example below and Mason creates the model for you.</span>
              <Example label="Use as request body" onApply={(v) => { const { r, models } = withModels(v, reqName + ' request'); if (r.root) setDraft({ ...draft, models, endpoints: draft.endpoints.map((x, i) => (i === sel ? { ...x, body: r.root!.model } : x)) }) }} />
            </div>
          )}
          {tab === 'responses' && (
            <div className="stack" style={{ gap: 12 }}>
              <div className="pr-grid pr-resp">
                <span className="pr-h">Status</span><span className="pr-h">Description</span><span className="pr-h">Model</span><span className="pr-h">List</span><span /><span />
                {e.responses.map((r, i) => (
                  <div key={i} className={cx('pr-row', resp === i && 'on')}>
                    <input className="martia-input mono" aria-label="Status" value={r.status} onChange={(ev) => setReply(i, { status: ev.target.value })} />
                    <input className="martia-input" aria-label="Description" placeholder="Description" value={r.desc} onChange={(ev) => setReply(i, { desc: ev.target.value })} />
                    <Select className="input" aria-label="Response model" value={r.model ?? ''} onChange={(ev) => setReply(i, { model: ev.target.value || undefined })}>{modelOpts}</Select>
                    <label className="pr-check"><input className="martia-check" type="checkbox" aria-label="List" checked={!!r.list} onChange={(ev) => setReply(i, { list: ev.target.checked })} /></label>
                    <Button size="sm" variant={resp === i ? 'outline' : 'ghost'} aria-pressed={resp === i} onClick={() => setResp(i)}>Example</Button>
                    <Button variant="ghost" size="sm" aria-label="Remove response" onClick={() => patch({ responses: e.responses.filter((_, j) => j !== i) })}>✕</Button>
                  </div>
                ))}
              </div>
              <div><Button variant="outline" size="sm" onClick={() => patch({ responses: [...e.responses, { status: '400', desc: 'Bad request' }] })}>+ Add response</Button></div>
              {e.responses[resp] && <Example label={`Use as ${e.responses[resp].status} response`} onApply={(v) => { const { r, models } = withModels(v, `${reqName} ${e.responses[resp].status}`); if (r.root) setDraft({ ...draft, models, endpoints: draft.endpoints.map((x, i) => (i === sel ? { ...x, responses: x.responses.map((y, j) => (j === resp ? { ...y, model: r.root!.model, list: r.root!.list } : y)) } : x)) }) }} />}
            </div>
          )}
        </div></div>
      )}
    </div>
  )
}
