import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Chip, Select } from '../components/ui'
import { repo } from '../data/repository'
import type { Workflow, WorkflowRun, WorkflowStep } from '../data/repository'
import { useApis, useEnvs, useTeams } from '../data/queries'
import { useCurrentUser } from '../auth/useCurrentUser'
import { Button } from '@martia_es/react'

const freshStep = (id: string): WorkflowStep => ({ id, api_slug: '', operation_id: '', name: '', input_mapping: {}, on_error: 'fail' })

export default function Workflows() {
  const apis = useApis()
  const me = useCurrentUser()
  const myTeams = useTeams().filter((t) => t.members.some((m) => (me.subject ? m.subject === me.subject : m.name === me.name)))
  const [team, setTeam] = useState('')
  const envs = useEnvs()
  const [runEnv, setRunEnv] = useState('')
  const [runInputs, setRunInputs] = useState('{}')
  const [run, setRun] = useState<WorkflowRun | null>(null)
  const [runError, setRunError] = useState('')
  const [canEdit, setCanEdit] = useState(true)
  const [rows, setRows] = useState<Workflow[]>([])
  const [selected, setSelected] = useState<string>('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [steps, setSteps] = useState<WorkflowStep[]>([freshStep('step-1')])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [activeNode, setActiveNode] = useState<number | null>(null)
  const [view, setView] = useState<'catalog' | 'editor'>('catalog')

  const reload = async () => {
    const data = await repo().workflows?.list() ?? []
    setRows(data)
  }
  useEffect(() => { void reload() }, [])
  // The catalog links straight to one workflow (`?id=`) or to a blank one (`?new=1`).
  const [params] = useSearchParams()
  const wanted = params.get('id')
  const blank = params.get('new') === '1'
  useEffect(() => { if (blank) open() }, [blank])
  useEffect(() => { const w = rows.find((r) => r.id === wanted); if (w && selected !== w.id) open(w) }, [rows, wanted])
  const options = useMemo(() => apis.flatMap((api) => api.ops.map((op) => ({
    api: api.slug, apiName: api.name, id: op.operationId ?? `${op.method.toLowerCase()}_${op.path.replace(/[^a-zA-Z0-9]+/g, '_')}`,
    label: `${op.method} ${op.path} · ${op.summary || 'Untitled operation'}`,
  }))), [apis])

  function open(w?: Workflow) {
    setView('editor')
    setSelected(w?.id ?? '')
    setTeam(w?.owner_team_id ?? myTeams[0]?.slug ?? '')
    setCanEdit(w ? w.can_edit !== false : true)
    setName(w?.name ?? '')
    setDescription(w?.description ?? '')
    setSteps(w?.steps.map((s) => ({ ...s, input_mapping: s.input_mapping ?? {} })) ?? [freshStep('step-1')])
    setActiveNode(null)
    setMessage('')
    setRun(null); setRunError('')
  }
  function patch(index: number, patchValue: Partial<WorkflowStep>) {
    setSteps((all) => all.map((s, i) => i === index ? { ...s, ...patchValue } : s))
  }
  async function save() {
    if (!name.trim() || !steps.length || steps.some((s) => !s.name.trim() || !s.api_slug || !s.operation_id)) {
      setMessage('Fill in the name, API and operation for every step.')
      return
    }
    if (!selected && !team) {
      setMessage('Join a team first: a workflow belongs to a team.')
      return
    }
    setBusy(true)
    try {
      const saved = await repo().workflows?.save({ ...(selected ? { id: selected } : { owner_team_id: team }), name: name.trim(), description: description.trim(), steps, status: 'draft' })
      await reload(); if (saved) setSelected(saved.id)
      setMessage('Workflow saved as draft.')
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not save.') }
    finally { setBusy(false) }
  }
  const canRun = Boolean(repo().workflows?.run)
  async function execute() {
    if (!selected) return
    let inputs: Record<string, unknown>
    try { inputs = JSON.parse(runInputs || '{}') as Record<string, unknown> } catch { setRunError('Inputs must be valid JSON.'); return }
    setRunError(''); setRun(null)
    try {
      let current = await repo().workflows!.run!(selected, runEnv || envs[0]?.name || '', inputs)
      setRun(current)
      while (current.status === 'running') {
        await new Promise((r) => setTimeout(r, 1000))
        current = await repo().workflows!.getRun!(selected, current.id)
        setRun(current)
      }
    } catch (e) { setRunError(e instanceof Error ? e.message : 'Could not run.') }
  }
  async function remove() {
    if (!selected) return
    await repo().workflows?.remove(selected); await reload(); open()
  }

  return <div className="page workflows-page">
    <div className="workflow-page-head"><div><h2><Link to="/catalog">Catalog</Link><span className="workflow-heading-sep">/</span> Workflows</h2><p className="muted">Design processes by connecting operations from your APIs.</p></div><div className="workflow-head-actions">{view === 'editor' && <Button variant="outline" onClick={() => setView('catalog')}>← All workflows</Button>}<Button  onClick={() => open()}>＋ New workflow</Button></div></div>
    {view === 'catalog' ? <section className="workflow-catalog" aria-label="Workflow catalog">
      <div className="workflow-catalog-head"><div><h3>All workflows</h3><p className="muted">{rows.length} {rows.length === 1 ? 'saved workflow' : 'saved workflows'}</p></div></div>
      {rows.length ? <div className="workflow-catalog-grid">{rows.map((w) => <button key={w.id} className="workflow-catalog-card" onClick={() => open(w)}><span className="workflow-catalog-icon">⌘</span><span className="workflow-catalog-copy"><b>{w.name}</b><small>{w.description || 'No description'}</small><span><Chip cls="c-grey">{w.status === 'active' ? 'Active' : 'Draft'}</Chip><small>{w.steps.length} {w.steps.length === 1 ? 'node' : 'nodes'}</small></span></span><b className="workflow-card-arrow">→</b></button>)}</div> : <div className="workflow-catalog-empty"><span>⌘</span><h3>No workflows yet</h3><p className="muted">Create a workflow to orchestrate operations across your APIs.</p><Button  onClick={() => open()}>＋ Create workflow</Button></div>}
    </section> : <>
    <section className="workflow-editor">
      <div className="workflow-topbar"><input className="workflow-title-input" aria-label="Workflow name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Workflow name" /><span className="workflow-status">Draft</span>{selected ? <span className="muted small" title="Only members of this team can edit it">Team: {team || '—'}{!canEdit && ' · read only'}</span> : <select aria-label="Owner team" value={team} onChange={(e) => setTeam(e.target.value)}>{myTeams.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}</select>}<span className="sp"/><Button variant="ghost" size="sm" onClick={() => setDescription((v) => v ? '' : 'Describe what this workflow solves.')}>Description</Button>{selected && <Button variant="ghost" size="sm" disabled={!canEdit} onClick={() => void remove()}>Delete</Button>}<span className="muted" role="status">{message}</span><Button size="sm" disabled={busy || !canEdit} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button></div>
      {description && <div className="workflow-description"><textarea aria-label="Description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Describe the workflow" rows={2} /></div>}
      <div className={`workflow-workspace${activeNode === null ? ' is-unselected' : ''}`}><div className="workflow-canvas" aria-label="Visual workflow editor">
        <div className="workflow-start"><span className="workflow-start-icon">▶</span><span><b>Start</b><small>Input</small></span></div><div className="workflow-connector workflow-connector--horizontal" aria-hidden="true"><i /></div>
        {steps.map((step, index) => { const picked = options.find((o) => o.api === step.api_slug && o.id === step.operation_id); return <div className="workflow-node-group" key={step.id}><div className="workflow-connector workflow-connector--horizontal" aria-hidden="true"><i /></div><button className={`workflow-node${activeNode === index ? ' is-active' : ''}`} onClick={() => setActiveNode(activeNode === index ? null : index)}><span className="workflow-node-icon">⇄</span><span className="workflow-node-copy"><small>{picked?.apiName ?? 'API'}</small><b>{step.name || picked?.label || `Operation ${index + 1}`}</b><small>{picked ? picked.label.split(' · ')[0] : 'Select an operation'}</small></span><span className="workflow-node-port" /></button></div> })}
        <div className="workflow-connector workflow-connector--horizontal" aria-hidden="true"><i /></div><div className="workflow-end"><span>✓</span> End</div><button className="workflow-add-node" aria-label="Add node" title="Add node" onClick={() => { setSteps((all) => [...all, freshStep(`step-${Date.now()}`)]); setActiveNode(steps.length) }}>＋</button>
      </div>
      <aside className="workflow-inspector">{activeNode === null ? <div className="workflow-inspector-empty"><span>⌘</span><b>Configure your workflow</b><p>Select a node to edit it or add operations from the panel.</p><div className="workflow-add-menu">{['API operation', 'Condition', 'Transformation'].map((kind) => <button key={kind} onClick={() => { setSteps((all) => [...all, freshStep(`step-${Date.now()}`)]); setActiveNode(steps.length) }}><span>＋</span><span>{kind}<small>{kind === 'API operation' ? 'Call an endpoint' : 'Coming soon'}</small></span></button>)}</div></div> : (() => { const step = steps[activeNode]; if (!step) return null; const candidates = options.filter((o) => !step.api_slug || o.api === step.api_slug); const picked = options.find((o) => o.api === step.api_slug && o.id === step.operation_id); return <div className="workflow-inspector-form"><div className="workflow-inspector-head"><span className="workflow-node-icon">⇄</span><div><small>NODE {String(activeNode + 1).padStart(2, '0')}</small><b>API operation</b></div><Button variant="ghost" size="sm" onClick={() => setActiveNode(null)}>×</Button></div><label className="f">Name<input className="martia-input" value={step.name} onChange={(e) => patch(activeNode, { name: e.target.value })} placeholder="Node name" /></label><label className="f">API<Select className="input" value={step.api_slug} onChange={(e) => patch(activeNode, { api_slug: e.target.value, operation_id: '' })}><option value="">Select API…</option>{apis.map((a) => <option key={a.slug} value={a.slug}>{a.name}</option>)}</Select></label><label className="f">Operation<Select className="input" value={step.operation_id} onChange={(e) => patch(activeNode, { operation_id: e.target.value })}><option value="">Select operation…</option>{candidates.map((o) => <option key={`${o.api}:${o.id}`} value={o.id}>{o.label}</option>)}</Select></label><label className="f">On error<Select className="input" value={step.on_error} onChange={(e) => patch(activeNode, { on_error: e.target.value as WorkflowStep['on_error'] })}><option value="fail">Stop workflow</option><option value="continue">Continue</option><option value="compensate">Run compensation</option></Select></label><label className="f">Input mapping<textarea className="martia-textarea workflow-mapping" value={JSON.stringify(step.input_mapping, null, 2)} onChange={(e) => { try { patch(activeNode, { input_mapping: JSON.parse(e.target.value) }) } catch { /* retain previous valid mapping */ } }} rows={5} /></label><p className="muted small">Use <code>{'{{input.name}}'}</code> for run inputs and <code>{'{{steps.<id>.body.field}}'}</code> for an earlier step's response. Keys: path_params, query, headers, body.</p>
          {step.on_error === 'compensate' && <>
            <label className="f">Undo operation<Select className="input" value={step.compensation?.operation_id ? `${step.compensation.api_slug}:${step.compensation.operation_id}` : ''} onChange={(e) => { const [api, ...rest] = e.target.value.split(':'); patch(activeNode, { compensation: api ? { api_slug: api, operation_id: rest.join(':'), input_mapping: step.compensation?.input_mapping ?? {} } : null }) }}>
              <option value="">None (nothing to undo)</option>{options.map((o) => <option key={`${o.api}:${o.id}`} value={`${o.api}:${o.id}`}>{o.apiName} · {o.label}</option>)}</Select></label>
            {step.compensation && <label className="f">Undo input mapping<textarea className="martia-textarea workflow-mapping" value={JSON.stringify(step.compensation.input_mapping, null, 2)} onChange={(e) => { try { patch(activeNode, { compensation: { ...step.compensation!, input_mapping: JSON.parse(e.target.value) } }) } catch { /* keep the last valid mapping */ } }} rows={4} /></label>}
            <p className="muted small">Runs, newest first, for the steps that completed before a failure.</p>
          </>}
          {picked && <Link to={`/apis/${picked.api}/try`}>Try operation →</Link>}<Button variant="ghost" size="sm" disabled={steps.length === 1} onClick={() => { setSteps((all) => all.filter((_, i) => i !== activeNode)); setActiveNode(null) }}>Delete node</Button></div> })()}</aside></div>
      <div className="workflow-footer"><span className="workflow-note">Draft · {steps.length} nodes</span><span className="sp"/><Button  disabled={busy || !canEdit} onClick={() => void save()}>{busy ? 'Saving…' : 'Save workflow'}</Button></div>
      {selected && canRun && <div className="workflow-run" aria-label="Run workflow">
        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b>Run</b>
          <Select className="input" aria-label="Environment" style={{ width: 160 }} value={runEnv || envs[0]?.name || ''} onChange={(e) => setRunEnv(e.target.value)}>{envs.map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}</Select>
          <Button size="sm" disabled={!canEdit || run?.status === 'running'} title={canEdit ? 'Calls the real APIs with the environment’s credentials' : 'Only the owner team can run it'} onClick={() => void execute()}>{run?.status === 'running' ? 'Running…' : 'Run now'}</Button>
          {run && <Chip>{run.status}</Chip>}
          <span className="muted" role="status">{runError}</span>
        </div>
        <label className="f">Inputs (JSON)<textarea className="martia-textarea workflow-mapping" aria-label="Run inputs" value={runInputs} onChange={(e) => setRunInputs(e.target.value)} rows={3} /></label>
        {run && <ol className="workflow-run-results">{run.results.map((r, i) => <li key={i}><span className={`chip st ${r.status === 'succeeded' ? 'st-ok' : r.status === 'failed' ? 'st-bad' : 'st-off'}`}>{r.status}</span> {r.kind === 'compensation' ? '↩ ' : ''}{r.name} <span className="muted small">{r.api_slug} · {r.operation_id}{r.http_status ? ` · HTTP ${r.http_status}` : ''} · {r.duration_ms} ms{r.error ? ` · ${r.error}` : ''}</span></li>)}</ol>}
      </div>}
    </section>
    </>}
  </div>
}
