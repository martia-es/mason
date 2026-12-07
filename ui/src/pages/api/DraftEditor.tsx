import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { Banner, Card, Chip, Empty, cx } from '../../components/ui'
import { ModalActions, closeModal, openModal } from '../../components/overlay'
import { useDiscardDraft, useDraft, usePublishDraft, useSaveDraft } from '../../data/queries'
import { compareVersions, countBySeverity, declaredVersion, withVersion } from '../../domain/drafts'
import type { Api, DraftAnalysis, DraftDetail } from '../../domain/types'
import type { TestEvidence } from '../../data/repository'
import { parseDoc, stringify } from '../../domain/contractEdit'
import { ChangeList } from '../../features/evolution/ChangeList'
import { Txt } from '../../features/evolution/Txt'
import { VisualEditor } from '../../features/evolution/VisualEditor'
import { Button } from '@martia_es/react'

type SaveState = 'saved' | 'dirty' | 'saving' | 'error'
const LABEL: Record<SaveState, string> = { saved: 'All changes saved', dirty: 'Unsaved changes…', saving: 'Saving…', error: 'Not saved' }

function ConfirmPublish({ version, base, breaking, onConfirm }: { version: string; base: string; breaking: number; onConfirm: () => void }) {
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Publish {version}?</h3>
      <ul className="muted" style={{ margin: '8px 0 16px 18px' }}>
        <li>It becomes a new version of the API, compared with {base}{breaking ? ` (${breaking} breaking change${breaking > 1 ? 's' : ''})` : ''}.</li>
        <li>Its contract can’t be edited afterwards: to change it, open a new draft.</li>
        <li>The draft is discarded.</li>
      </ul>
      <ModalActions>
        <Button variant="outline" onClick={closeModal}>Cancel</Button>
        <Button  onClick={() => { closeModal(); onConfirm() }}>Publish {version}</Button>
      </ModalActions>
    </>
  )
}

function ConfirmDiscard({ base, onConfirm }: { base: string; onConfirm: () => void }) {
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Discard this draft?</h3>
      <p className="muted" style={{ margin: '8px 0 16px' }}>Every edit made to it since it was opened from {base} is lost. Version {base} itself doesn’t change.</p>
      <ModalActions>
        <Button variant="outline" onClick={closeModal}>Keep editing</Button>
        <Button variant="danger" onClick={() => { closeModal(); onConfirm() }}>Discard draft</Button>
      </ModalActions>
    </>
  )
}

/** One line of the publish checklist: a tick when it holds, a dot while it is pending, an empty ring when it blocks. */
function Step({ ok, wait, children }: { ok: boolean; wait?: boolean; children: React.ReactNode }) {
  const state = ok ? 'ok' : wait ? 'wait' : 'bad'
  return (
    <div className={`step ${state}`}>
      <span className="step__icon" aria-hidden>
        {ok && <svg viewBox="0 0 12 12"><path d="M2.5 6.2 5 8.6l4.5-5" /></svg>}
        {state === 'bad' && <svg viewBox="0 0 12 12"><path d="M6 3v3.6M6 9h0" /></svg>}
      </span>
      <span>{children}</span>
    </div>
  )
}

/** Loads the draft, then hands it to the editor, which owns the text from there on. */
export default function DraftEditor() {
  const a = useOutletContext<Api>()
  const { id = '' } = useParams()
  const q = useDraft(a.slug, id)
  if (q.isError) return <Card><Empty>This draft doesn’t exist any more. <Link to={`/apis/${a.slug}/versions`}>Back to versions</Link></Empty></Card>
  if (!q.data) return <p className="muted">Loading the draft…</p>
  return <Editor key={id} api={a} id={id} initial={q.data} />
}

/** Edit a contract as a draft: every pause saves it, and the service answers with what the change does to clients. */
function Editor({ api: a, id, initial }: { api: Api; id: string; initial: DraftDetail }) {
  const go = useNavigate()
  const save = useSaveDraft(a.slug, id)
  const publish = usePublishDraft()
  const discard = useDiscardDraft()
  const [text, setText] = useState(initial.text)
  const [analysis, setAnalysis] = useState<DraftAnalysis>(initial.analysis)
  const [state, setState] = useState<SaveState>('saved')
  const [problem, setProblem] = useState('')
  const [ciReport, setCiReport] = useState('')
  const [mode, setMode] = useState<'visual' | 'code'>('visual')
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef(0)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const push = (t: string) => {
    const n = ++latest.current
    setState('saving')
    save.mutate(t, {
      onSuccess: (d) => { if (n === latest.current) { setAnalysis(d.analysis); setProblem(''); setState('saved') } },
      onError: (e) => { if (n === latest.current) { setProblem(e.message); setState('error') } },
    })
  }
  const edit = (next: string) => {
    setText(next); setState('dirty')
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => push(next), 600)
  }

  const base = initial.base
  const declared = declaredVersion(text)
  const doc = parseDoc(text)
  const { suggestedVersion: suggested } = analysis
  const same = declared === base
  const tooLow = declared !== undefined && !same && compareVersions(declared, suggested) < 0
  const adopt = withVersion(text, suggested)
  const counts = countBySeverity(analysis.changes)
  const invalid = analysis.errors.length > 0
  // Semver: a breaking change needs a new major (the service refuses it otherwise); anything else only needs a new number.
  const versionOk = !!declared && !same && !(analysis.breaking > 0 && tooLow)
  const ready = state === 'saved' && !invalid && versionOk
  const parsedReport = (): TestEvidence | undefined => {
    try {
      const evidence = JSON.parse(ciReport) as TestEvidence
      if (!initial.contractSha256 || evidence.contract_sha256 !== initial.contractSha256) throw new Error('The CI report does not match the current draft contract hash.')
      if (!Array.isArray(evidence.covered_operations) || evidence.owner_tests_total < 1 || evidence.owner_tests_passed !== evidence.owner_tests_total) throw new Error('The CI report must show every owner test passed and list covered operations.')
      return evidence
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Paste a valid CI report JSON.'); return undefined }
  }
  const done = (to: string) => go(to)
  const setVersion = (v: string) => doc && v.trim() && edit(stringify({ ...doc, info: { ...(doc.info ?? {}), version: v.trim() } }))

  return (
    <>
      <div className="ph">
        <div className="t"><h2>Editing a contract</h2><div className="muted">A draft of <span className="mono">{base}</span>. Pick an endpoint and change it. Versions never change: when you’re done, publish it as a new one.</div></div>
        <span className="sp" />
        <span className="faint small" role="status">{LABEL[state]}</span>
        <Button variant="outline" className="danger" disabled={discard.isPending}
          onClick={() => openModal(<ConfirmDiscard base={base} onConfirm={() => discard.mutate({ slug: a.slug, id }, { onSuccess: () => done(`/apis/${a.slug}/versions`) })} />)}>Discard draft</Button>
      </div>
      <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1.7fr) minmax(300px,1fr)' }}>
        <div className="stack" style={{ gap: 10, minWidth: 0 }}>
          <div className="seg martia-seg" role="tablist" aria-label="How to edit" style={{ alignSelf: 'flex-start' }}>
            <button role="tab" aria-selected={mode === 'visual'} className={cx('martia-seg__item', mode === 'visual' && 'on')} onClick={() => setMode('visual')}>Visual</button>
            <button role="tab" aria-selected={mode === 'code'} className={cx('martia-seg__item', mode === 'code' && 'on')} onClick={() => setMode('code')}>Code</button>
          </div>
          {mode === 'visual' ? (
            doc ? <VisualEditor doc={doc} changes={analysis.changes} onChange={(next) => edit(stringify(next))} />
              : <Banner kind="info">The visual editor needs the contract as JSON. It is YAML or isn’t valid yet: fix it in the <b>Code</b> tab.</Banner>
          ) : (
            <section className="card martia-card martia-card--flush">
              <textarea className="martia-textarea mono" aria-label="Contract (JSON or YAML)" value={text} spellCheck={false} wrap="off"
                onChange={(e) => edit(e.target.value)}
                style={{ width: '100%', minHeight: '70vh', border: 0, resize: 'vertical', whiteSpace: 'pre', overflow: 'auto', fontSize: 13, lineHeight: 1.5 }} />
            </section>
          )}
        </div>
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>
          {problem && <Banner kind="bad"><b>Action blocked.</b> {problem}</Banner>}
          {analysis.errors.length > 0 && (
            <Banner kind="bad"><b>Not a valid OpenAPI 3.1 document yet.</b>
              <ul style={{ margin: '4px 0 0 16px' }}>{analysis.errors.slice(0, 6).map((e, i) => <li key={i} className="mono small">{e}</li>)}{analysis.errors.length > 6 && <li>…and {analysis.errors.length - 6} more</li>}</ul>
            </Banner>
          )}
          <Card title="Publish this draft as a new version">
            <div className="b stack" style={{ gap: 14 }}>
              <Step ok={state === 'saved' && !problem} wait={state === 'saving' || state === 'dirty'}>{state === 'saved' && !problem ? 'Draft saved' : state === 'error' ? 'Not saved' : 'Saving…'}</Step>
              <Step ok={!invalid}>{invalid ? `The contract has ${analysis.errors.length} error${analysis.errors.length > 1 ? 's' : ''}: fix them first` : 'Valid OpenAPI 3.1'}</Step>
              <div className="stack" style={{ gap: 8 }}>
                <Step ok={!invalid && versionOk} wait={invalid}>New version number</Step>
                <div className="row wrap" style={{ gap: 8, paddingLeft: 26 }}>
                  <span className="mono muted">{base}</span><span className="faint">→</span>
                  {doc ? <Txt className="martia-input mono" aria-label="New version number" value={declared ?? ''} placeholder="1.2.0" style={{ width: 120 }} onCommit={setVersion} /> : <span className="mono">{declared ?? '—'}</span>}
                  {adopt && !invalid && declared !== suggested && <Button variant="soft" size="sm" onClick={() => edit(adopt)}>Use {suggested}</Button>}
                </div>
                <p className="help" style={{ paddingLeft: 26 }}>
                  {invalid ? 'Available once the contract is valid.'
                    : !analysis.modified ? `No edits yet: this is still exactly ${base}.`
                    : same && !analysis.changes.length ? `Your edits only touch documentation (summaries, descriptions…): clients can’t notice them. ${base} already exists and can’t be replaced: pick a new number.`
                    : same ? `${base} already exists and can’t be replaced: pick a new number${analysis.breaking > 0 ? `, ${suggested} or higher for these breaking changes` : ''}.`
                    : analysis.breaking > 0 && tooLow ? `${analysis.breaking} breaking change${analysis.breaking > 1 ? 's' : ''}: needs a new major version, ${suggested} or higher.`
                    : tooLow ? `Semver suggests at least ${suggested} for these changes.`
                    : `Good: ${declared} fits these changes.`}
                </p>
              </div>
              <div className="stack" style={{ gap: 6 }}>
                <span className="faint small b">Contract hash for CI</span>
                <code className="mono small" style={{ overflowWrap: 'anywhere' }}>{initial.contractSha256 ?? 'Save the draft to calculate its hash.'}</code>
                <label className="f">Successful CI report (JSON)
                  <textarea className="martia-textarea mono" rows={8} value={ciReport} onChange={(e) => { setCiReport(e.target.value); setProblem('') }} spellCheck={false} placeholder="Paste the report produced by CI" />
                  <span className="help">CI must test this exact draft hash, cover every operation, and pass all selected consumer cases.</span>
                </label>
              </div>
              <Button  style={{ width: '100%', justifyContent: 'center' }} disabled={!ready || publish.isPending}
                onClick={() => {
                  const evidence = parsedReport()
                  if (!evidence) return
                  openModal(<ConfirmPublish version={declared!} base={base} breaking={analysis.breaking}
                    onConfirm={() => publish.mutate({ slug: a.slug, id, evidence }, { onSuccess: () => done(`/apis/${a.slug}/versions?v=${declared}`) })} />)
                }}>
                {declared && !same ? `Publish ${declared}` : 'Publish'}
              </Button>
            </div>
          </Card>
          <Card title={`Changes against ${base}`} count={analysis.errors.length ? '—' : analysis.changes.length}
            action={!analysis.errors.length && (<span className="row" style={{ gap: 6 }}>
              {counts.breaking > 0 && <Chip cls="c-rose">{counts.breaking} breaking</Chip>}
              {counts.warning > 0 && <Chip cls="c-sand">{counts.warning} to review</Chip>}
            </span>)}>
            {analysis.errors.length ? <Empty>Fix the errors to see what changes.</Empty> : <ChangeList changes={analysis.changes} base={base} />}
          </Card>
          {analysis.lintScore !== null && (
            <Card title="Design" count={analysis.lintScore}>
              {analysis.lint.length ? analysis.lint.slice(0, 8).map((f, i) => (
                <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Chip cls="bad" mono>{f.rule}</Chip><span className="ell" title={f.message}>{f.location} · {f.message}</span></div>
              )) : <Empty>No findings.</Empty>}
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
