import { useState } from 'react'
import { Chip, Method, Select } from '../../components/ui'
import { ModalActions, closeModal, openModal } from '../../components/overlay'
import {
  SCALARS, addBody, addOperation, addParam, addResponse, addResponseBody, bodyOf, edit, listOps, mediaOf, opAt, opKey, paramRows,
  removeBody, removeOperation, removeParam, removeResponse, removeResponseBody, responseNode, responseRows, setBodyRequired, setDeprecated,
  setOpText, setParam, setResponseDescription, type Doc,
} from '../../domain/contractEdit'
import { countBySeverity } from '../../domain/drafts'
import type { ContractChange } from '../../domain/types'
import { SchemaFields } from './SchemaFields'
import { Txt } from './Txt'
import AddResource from '../builder/AddResource'
import { Button } from '@martia_es/react'

const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const impactOf = (changes: ContractChange[], key: string) => countBySeverity(changes.filter((c) => c.location === key || c.location.startsWith(key + ' ')))

function ConfirmRemove({ what, note, onConfirm }: { what: string; note: string; onConfirm: () => void }) {
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Remove {what}?</h3>
      <p className="muted" style={{ margin: '8px 0 16px' }}>{note}</p>
      <ModalActions>
        <Button variant="outline" onClick={closeModal}>Cancel</Button>
        <Button variant="danger" onClick={() => { closeModal(); onConfirm() }}>Remove</Button>
      </ModalActions>
    </>
  )
}

function Impact({ changes, k }: { changes: ContractChange[]; k: string }) {
  const n = impactOf(changes, k)
  return (
    <span className="row" style={{ gap: 4 }}>
      {n.breaking > 0 && <Chip cls="c-rose" title="Breaking changes in this endpoint">{n.breaking}</Chip>}
      {n.warning > 0 && <Chip cls="c-sand" title="Changes to review in this endpoint">{n.warning}</Chip>}
      {n.compatible > 0 && <Chip cls="c-mint" title="Compatible changes in this endpoint">{n.compatible}</Chip>}
    </span>
  )
}

/** Edit a contract endpoint by endpoint. Every change goes straight into the document; the diff on the side says what it does to clients. */
export function VisualEditor({ doc, onChange, changes }: { doc: Doc; onChange: (next: Doc) => void; changes: ContractChange[] }) {
  const ops = listOps(doc)
  const [picked, setPicked] = useState<string>()
  const sel = ops.find((o) => o.key === picked) ?? ops[0]
  const [verb, setVerb] = useState('GET')
  const [path, setPath] = useState('')
  const [adding, setAdding] = useState(false)

  const addGenerated = (next: Doc) => {
    onChange(next)
    setPicked(listOps(next).find((o) => !ops.some((old) => old.key === o.key))?.key)
    setAdding(false)
  }

  const add = () => {
    const p = path.trim()
    if (!p || ops.some((o) => o.key === opKey(verb, p.startsWith('/') ? p : `/${p}`))) return
    let key = ''
    onChange(edit(doc, (d) => { key = addOperation(d, verb, p) }))
    setPicked(key)
    setPath('')
    setAdding(false)
  }

  return (
    <div className="ve"><div className="ve-grid">
      <aside className="card martia-card martia-card--flush eplist">
        <div className="h">Endpoints<span className="sp" /><span className="chip">{ops.length}</span></div>
        <div className="eplist-items">
          {ops.map((o) => (
            <button key={o.key} className="tr" aria-pressed={!adding && o.key === sel?.key} onClick={() => { setPicked(o.key); setAdding(false) }}
              style={{ gridTemplateColumns: '54px minmax(0,1fr) auto', width: '100%', border: 0, borderTop: '1px solid var(--line)', background: !adding && o.key === sel?.key ? 'var(--accent-soft)' : 'none', cursor: 'pointer', textAlign: 'left' }}>
              <Method m={o.method} /><span className="mono ell" title={o.path} style={{ textDecoration: o.deprecated ? 'line-through' : undefined }}>{o.path}</span><Impact changes={changes} k={o.key} />
            </button>
          ))}
        </div>
        <div className="epadd">
          <div className="epadd-row">
            <Select className="input" aria-label="Method of the new endpoint" value={verb} onChange={(e) => setVerb(e.target.value)}>{VERBS.map((v) => <option key={v}>{v}</option>)}</Select>
            <input className="martia-input mono" aria-label="Path of the new endpoint" placeholder="/path" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          </div>
          <Button variant="soft" size="sm" onClick={add} disabled={!path.trim()}>Add endpoint</Button>
          <span className="epadd-or">or</span>
          <Button variant="outline" size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add resource</Button>
          <span className="help">Generates several endpoints: CRUD, async job or action.</span>
        </div>
      </aside>
      {adding ? <AddResource doc={doc} onAdd={addGenerated} onClose={() => setAdding(false)} />
        : sel ? <OperationForm key={sel.key} doc={doc} k={sel.key} changes={changes} onChange={onChange} onRemoved={() => setPicked(undefined)} />
        : <div className="card martia-card martia-card--flush"><div className="empty martia-empty"><h3>No endpoints yet.</h3><p className="muted">Add one from the endpoint list.</p></div></div>}
    </div></div>
  )
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <section className="card martia-card martia-card--flush"><div className="h">{title}<span className="sp" />{action}</div><div className="b stack" style={{ gap: 10 }}>{children}</div></section>
}

function OperationForm({ doc, k, changes, onChange, onRemoved }: { doc: Doc; k: string; changes: ContractChange[]; onChange: (next: Doc) => void; onRemoved: () => void }) {
  const op = opAt(doc, k)
  const [status, setStatus] = useState<string | undefined>()
  const [newStatus, setNewStatus] = useState('')
  if (!op) return null
  const [method, ...rest] = k.split(' ')
  const path = rest.join(' ')
  const mutate = (fn: (o: Record<string, any>, d: Doc) => void) => onChange(edit(doc, (d) => { const o = opAt(d, k); if (o) fn(o, d) })) // eslint-disable-line @typescript-eslint/no-explicit-any
  const params = paramRows(doc, op)
  const body = bodyOf(doc, op)
  const responses = responseRows(doc, op)
  const cur = responses.find((r) => r.status === status) ?? responses[0]

  return (
    <div className="stack" style={{ gap: 14, minWidth: 0 }}>
      <section className="card martia-card martia-card--flush">
        <div className="b stack" style={{ gap: 12, paddingTop: 18 }}>
          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
            <Method m={method} big /><b className="mono" style={{ fontSize: 16 }}>{path}</b><Impact changes={changes} k={k} /><span className="sp" />
            <Button variant="outline" size="sm" className="danger" onClick={() => openModal(<ConfirmRemove what={k} note="Clients that call it will break. The comparison on the right will list it as a breaking change." onConfirm={() => { onChange(edit(doc, (d) => removeOperation(d, k))); onRemoved() }} />)}>Remove endpoint</Button>
          </div>
          <label className="f">Summary<Txt className="martia-input" value={String(op.summary ?? '')} placeholder="One line: what it does" onCommit={(v) => mutate((o) => setOpText(o, 'summary', v))} /></label>
          <label className="f">Description
            <textarea key={String(op.description ?? '')} className="martia-textarea" rows={2} defaultValue={String(op.description ?? '')} onBlur={(e) => e.target.value !== (op.description ?? '') && mutate((o) => setOpText(o, 'description', e.target.value))} />
          </label>
          <div className="row wrap" style={{ gap: 14 }}>
            <label className="f" style={{ flex: 1, minWidth: 200 }}>operationId<Txt className="martia-input mono" value={String(op.operationId ?? '')} onCommit={(v) => mutate((o) => setOpText(o, 'operationId', v.trim()))} /></label>
            <label className="row" style={{ gap: 8, paddingTop: 20 }}><input className="martia-check" type="checkbox" checked={!!op.deprecated} onChange={(e) => mutate((o) => setDeprecated(o, e.target.checked))} />Deprecated</label>
          </div>
        </div>
      </section>

      <Section title="Parameters" action={<Button variant="soft" size="sm" onClick={() => mutate(addParam)}>+ Add</Button>}>
        {params.length ? (
          <div className="pr-grid" style={{ gridTemplateColumns: '88px minmax(100px,1fr) 100px 58px minmax(100px,1.2fr) 28px' }}>
            <span className="pr-h">In</span><span className="pr-h">Name</span><span className="pr-h">Type</span><span className="pr-h">Required</span><span className="pr-h">Description</span><span />
            {params.map((p) => p.readonly ? (
              <div key={p.index} className="pr-row"><span className="chip mono">{p.in}</span><span className="mono ell">{p.name}</span><span className="faint">{p.type}</span><span className="faint">{p.required ? 'yes' : 'no'}</span><span className="faint small">shared parameter</span><span /></div>
            ) : (
              <div key={p.index} className="pr-row">
                <Select className="input" aria-label={`Where ${p.name} goes`} value={p.in} onChange={(e) => mutate((o) => setParam(o, p.index, { in: e.target.value }))}>{['query', 'header', 'path', 'cookie'].map((x) => <option key={x}>{x}</option>)}</Select>
                <Txt className="martia-input mono" aria-label={`Name of parameter ${p.name}`} value={p.name} onCommit={(v) => v.trim() && mutate((o) => setParam(o, p.index, { name: v.trim() }))} />
                <Select className="input" aria-label={`Type of ${p.name}`} value={p.type} onChange={(e) => mutate((o) => setParam(o, p.index, { type: e.target.value }))}>{[...new Set([...SCALARS, p.type])].map((x) => <option key={x}>{x}</option>)}</Select>
                <label className="pr-check"><input className="martia-check" type="checkbox" aria-label={`${p.name} is required`} checked={p.required} disabled={p.in === 'path'} onChange={(e) => mutate((o) => setParam(o, p.index, { required: e.target.checked }))} /></label>
                <Txt className="martia-input" aria-label={`Description of ${p.name}`} value={p.description} onCommit={(v) => mutate((o) => setParam(o, p.index, { description: v }))} />
                <Button variant="ghost" size="sm" className="danger" aria-label={`Remove parameter ${p.name}`} onClick={() => mutate((o) => removeParam(o, p.index))}>×</Button>
              </div>
            ))}
          </div>
        ) : <span className="muted">No parameters.</span>}
      </Section>

      <Section title="Request body" action={body
        ? <Button variant="ghost" size="sm" className="danger" onClick={() => openModal(<ConfirmRemove what="the request body" note="Clients that send a body keep working only if the server ignores it. The comparison will flag it." onConfirm={() => mutate(removeBody)} />)}>Remove body</Button>
        : <Button variant="soft" size="sm" onClick={() => mutate(addBody)}>+ Add body</Button>}>
        {body ? (
          <>
            <div className="row wrap" style={{ gap: 12 }}>
              <Chip cls="c-grey" mono>{body.media || 'no content'}</Chip>
              <label className="row" style={{ gap: 8 }}><input className="martia-check" type="checkbox" checked={body.required} onChange={(e) => mutate((o, d) => setBodyRequired(d, o, e.target.checked))} />Required</label>
            </div>
            <SchemaFields doc={doc} onChange={onChange} find={(d) => { const o = opAt(d, k); const b = o && bodyOf(d, o); return b?.holder.schema }} />
          </>
        ) : <span className="muted">This endpoint takes no body.</span>}
      </Section>

      <Section title="Responses" action={
        <span className="row" style={{ gap: 6 }}>
          <input className="martia-input mono" aria-label="Status of the new response" placeholder="404" value={newStatus} onChange={(e) => setNewStatus(e.target.value)} style={{ width: 80 }}
            onKeyDown={(e) => { if (e.key === 'Enter' && newStatus.trim()) { mutate((o) => addResponse(o, newStatus.trim())); setStatus(newStatus.trim()); setNewStatus('') } }} />
          <Button variant="soft" size="sm" disabled={!newStatus.trim()} onClick={() => { mutate((o) => addResponse(o, newStatus.trim())); setStatus(newStatus.trim()); setNewStatus('') }}>+ Add</Button>
        </span>}>
        <div className="row wrap" style={{ gap: 6 }}>
          {responses.map((r) => <button key={r.status} className={`dom${r.status === cur?.status ? ' on' : ''}`} onClick={() => setStatus(r.status)}>{r.status}</button>)}
        </div>
        {cur ? (
          <>
            <label className="f">Description<Txt className="martia-input" value={cur.description} onCommit={(v) => mutate((o, d) => setResponseDescription(d, o, cur.status, v))} /></label>
            {cur.media || responseNode(doc, op, cur.status)?.content ? (
              <>
                <div className="row wrap" style={{ gap: 12 }}>
                  <Chip cls="c-grey" mono>{mediaOf(responseNode(doc, op, cur.status) ?? {}).media || 'no content'}</Chip>
                  <Button variant="ghost" size="sm" className="danger" onClick={() => mutate((o, d) => removeResponseBody(d, o, cur.status))}>Remove body</Button>
                </div>
                <SchemaFields doc={doc} onChange={onChange} find={(d) => { const o = opAt(d, k); const r = o && responseNode(d, o, cur.status); return r && mediaOf(r).holder.schema }} />
              </>
            ) : <div><Button variant="soft" size="sm" onClick={() => mutate((o, d) => addResponseBody(d, o, cur.status))}>+ Add body</Button></div>}
            <div><Button variant="ghost" size="sm" className="danger" disabled={responses.length < 2} title={responses.length < 2 ? 'An endpoint needs at least one response' : undefined}
              onClick={() => openModal(<ConfirmRemove what={`response ${cur.status}`} note="Clients may rely on it. The comparison will flag it as breaking." onConfirm={() => mutate((o) => removeResponse(o, cur.status))} />)}>Remove response {cur.status}</Button></div>
          </>
        ) : <span className="muted">No responses.</span>}
      </Section>
    </div>
  )
}
