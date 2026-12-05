import { useMemo, useState } from 'react'
import { Card, cx } from '../components/ui'
import { emptyDraft, problems, toContract, type Draft } from '../domain/builder'
import LivePreview from '../features/builder/LivePreview'
import SwaggerView from '../features/builder/SwaggerView'
import Designer from '../features/builder/Designer'
import Guided from '../features/builder/Guided'
import { canGuide } from '../data/queries'
import Import from './Import'
import { Crumb } from '../layout/AppShell'

export default function Create() {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [mode, setMode] = useState<'guided' | 'design' | 'import'>(canGuide() ? 'guided' : 'design')
  const [view, setView] = useState<'findings' | 'openapi' | 'docs'>('findings')
  const [handoff, setHandoff] = useState<string | undefined>()
  const errs = useMemo(() => problems(draft), [draft])
  const contract = useMemo(() => toContract(draft), [draft])
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p })

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'New Catalog' }]} />
      <div className="ph wide"><div className="t"><h1>New Catalog</h1><div className="muted">Design it here or import an OpenAPI contract. You review the result before anything is saved.</div></div></div>
      <div className="stack" style={{ gap: 18 }}>
        <div className="row wrap">
          <div className="seg" role="group" aria-label="How to create it">
            {([...(canGuide() ? [['guided', 'Guided'] as const] : []), ['design', canGuide() ? 'Advanced editor' : 'Design it here'] as const, ['import', 'Import a contract'] as const]).map(([k, l]) => <button key={k} className={cx(mode === k && 'on')} onClick={() => setMode(k)}>{l}</button>)}
          </div>
          <span className="help">{mode === 'guided' ? 'Pick a pattern and fill a few fields: Mason generates the contract.' : mode === 'design' ? 'Describe each request and paste JSON examples to infer its models, or edit the models yourself.' : 'Upload a file, paste it, or fetch it from a URL.'}</span>
        </div>
        {mode === 'import' ? <Import key={handoff ?? 'blank'} embedded initial={handoff} /> : mode === 'guided' ? <Guided onReview={(c) => { setHandoff(c); setMode('import') }} /> : (
          <>
            <div className="bld-layout">
              <div className="stack bld-builder" style={{ gap: 18 }}>
                <Card title="API details"><div className="b row wrap" style={{ gap: 14, paddingTop: 22, alignItems: 'flex-end' }}>
                  <label className="f" style={{ flex: 2, minWidth: 220 }}>Name<input className="input" placeholder="Shipping Labels" value={draft.title} onChange={(e) => set({ title: e.target.value })} /></label>
                  <label className="f" style={{ width: 120 }}>Version<input className="input mono" value={draft.version} onChange={(e) => set({ version: e.target.value })} /></label>
                  <label className="f" style={{ flex: 3, minWidth: 240 }}>Description<input className="input" placeholder="What is this API for?" value={draft.desc} onChange={(e) => set({ desc: e.target.value })} /></label>
                </div></Card>
                <Designer draft={draft} setDraft={setDraft} />
              </div>
              <aside className="stack bld-preview" style={{ gap: 14 }}>
                <div className="bld-preview-heading"><b>Live preview</b><span className="help">{view === 'findings' ? 'Recomputed on every edit.' : view === 'openapi' ? 'Generated, read-only.' : 'Interactive API documentation.'}</span></div>
                <div className="seg" role="group" aria-label="Preview">
                  {([['findings', 'Findings'], ['openapi', 'OpenAPI'], ['docs', 'Documentation']] as const).map(([k, l]) => <button key={k} className={cx(view === k && 'on')} onClick={() => setView(k)}>{l}</button>)}
                </div>
                {view === 'findings' && <LivePreview contract={contract} />}
                {view === 'openapi' && <Card><pre className="mono bld-pre">{contract}</pre></Card>}
                {view === 'docs' && <Card className="bld-swagger-card"><SwaggerView draft={draft} /></Card>}
              </aside>
              <div className="row bld-review">
                <button className="btn pri" disabled={errs.length > 0} onClick={() => { setHandoff(contract); setMode('import') }}>Review and import</button>
                <span className="help">{errs[0] ?? 'Next you choose the slug and owner team, and see the design findings.'}</span>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  )
}
