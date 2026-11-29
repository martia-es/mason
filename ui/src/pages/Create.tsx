import { useMemo, useState } from 'react'
import { Card, cx } from '../components/ui'
import { emptyDraft, problems, toContract, type Draft } from '../domain/builder'
import LivePreview from '../features/builder/LivePreview'
import SwaggerView from '../features/builder/SwaggerView'
import Designer from '../features/builder/Designer'
import Import from './Import'
import { Crumb } from '../layout/AppShell'

export default function Create() {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [mode, setMode] = useState<'design' | 'import'>('design')
  const [handoff, setHandoff] = useState<string | undefined>()
  const errs = useMemo(() => problems(draft), [draft])
  const contract = useMemo(() => toContract(draft), [draft])
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p })

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'New API' }]} />
      <div className="ph wide"><div className="t"><h1>New API</h1><div className="muted">Design it here or import an OpenAPI contract. You review the result before anything is saved.</div></div></div>
      <div className="stack" style={{ gap: 18 }}>
        <div className="row wrap">
          <div className="seg" role="group" aria-label="How to create it">
            {([['design', 'Design it here'], ['import', 'Import a contract']] as const).map(([k, l]) => <button key={k} className={cx(mode === k && 'on')} onClick={() => setMode(k)}>{l}</button>)}
          </div>
          <span className="help">{mode === 'design' ? 'Describe each request and paste JSON examples to infer its models, or edit the models yourself.' : 'Upload a file, paste it, or fetch it from a URL.'}</span>
        </div>
        {mode === 'import' ? <Import key={handoff ?? 'blank'} embedded initial={handoff} /> : (
          <>
            <Card><div className="b row wrap" style={{ gap: 14, paddingTop: 22, alignItems: 'flex-end' }}>
              <label className="f" style={{ flex: 2, minWidth: 220 }}>Name<input className="input" placeholder="Shipping Labels" value={draft.title} onChange={(e) => set({ title: e.target.value })} /></label>
              <label className="f" style={{ width: 120 }}>Version<input className="input mono" value={draft.version} onChange={(e) => set({ version: e.target.value })} /></label>
              <label className="f" style={{ flex: 3, minWidth: 240 }}>Description<input className="input" placeholder="What is this API for?" value={draft.desc} onChange={(e) => set({ desc: e.target.value })} /></label>
            </div></Card>
            <Designer draft={draft} setDraft={setDraft} />
            <LivePreview contract={contract} />
            <div className="bld-docs">
              <Card title="OpenAPI preview" action={<span className="help">generated, read-only</span>}><pre className="mono bld-pre">{contract}</pre></Card>
              <Card title="Documentation" action={<span className="help">live, like Swagger UI</span>}><SwaggerView draft={draft} /></Card>
            </div>
            <div className="row">
              <button className="btn pri" disabled={errs.length > 0} onClick={() => { setHandoff(contract); setMode('import') }}>Review and import</button>
              <span className="help">{errs[0] ?? 'Next you choose the slug and owner team, and see the design findings.'}</span>
            </div>
          </>
        )}
      </div>
    </>
  )
}
