import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { Card, Chip, Empty, Score, StatusChip, cx } from '../../components/ui'
import { openModal } from '../../components/overlay'
import { StatusDialog } from '../../components/StatusDialog'
import { sha } from '../../domain/format'
import { NEXT, NEXT_VERB, STATUS, STATUS_ORDER, findings, score } from '../../domain/rules'
import type { Api } from '../../domain/types'
import { DeploymentsCard, DraftsCard, EditContractButton } from '../../features/evolution/EvolutionPanels'

const cols = '70px 110px 56px minmax(0,1fr)'

export default function Versions() {
  const a = useOutletContext<Api>()
  const [params, setParams] = useSearchParams()
  const sel = a.versions.find((x) => x.v === params.get('v')) ?? a.versions[0]
  const fs = findings(a, sel)
  const nx = NEXT[sel.status]
  // While the API itself is a draft it is published as a whole from the header: no per-version status.
  const first = a.status === 'draft'
  const compareFrom = a.versions.find((x) => x.v !== sel.v)?.v ?? sel.v
  const root = `/apis/${a.slug}`
  const fp = sha(a.slug, sel.v)

  return (
    <>
      <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: '420px minmax(0,1fr)' }}>
        <section className="card">
          <div className="tr th" style={{ gridTemplateColumns: cols }}><span>Version</span><span>Status</span><span>Score</span><span>Imported</span></div>
          {a.versions.map((x) => (
            <button
              key={x.v}
              className="tr"
              onClick={() => setParams({ v: x.v }, { replace: true })}
              style={{ gridTemplateColumns: cols, width: '100%', border: 0, borderTop: '1px solid var(--line)', background: x.v === sel.v ? 'var(--accent-soft)' : 'none', cursor: 'pointer', textAlign: 'left' }}
            >
              <b className="mono">{x.v}</b>{first ? <span className="faint">—</span> : <StatusChip status={x.status} />}<Score n={score(x)} /><span className="muted">{x.age}</span>
            </button>
          ))}
          <div className="pad faint small" style={{ borderTop: '1px solid var(--line)' }}>
            Importing a contract with an existing version number is refused. Change <span className="mono">info.version</span> to add a new one.
          </div>
        </section>
        <section className="stack" style={{ gap: 14, minWidth: 0 }}>
          <div className="card pad stack" style={{ gap: 14 }}>
            <div className="row wrap">
              <h2 className="mono" style={{ fontSize: 22 }}>{sel.v}</h2>{!first && <StatusChip status={sel.status} />}<span className="sp" />
              <Link className="btn sec sm" to={`${root}/try?v=${sel.v}`}>Preview endpoints</Link>
              <EditContractButton api={a} version={sel} />
              {nx && !first && <button className="btn pri sm" onClick={() => openModal(<StatusDialog api={a} version={sel} />)}>{NEXT_VERB[nx]}…</button>}
            </div>
            {!first && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="faint small b">Lifecycle</span>
              <div className="row wrap">
                {STATUS_ORDER.map((s, i) => (
                  <span key={s} className="row" style={{ gap: 10 }}>
                    {i > 0 && <span className="faint">→</span>}
                    <span className={cx('chip', s === sel.status && `st ${STATUS[s].cls}`)} style={{ opacity: s === sel.status ? 1 : 0.6 }}>{STATUS[s].label}</span>
                  </span>
                ))}
              </div>
              <p className="help">A version only moves forward. Its contract never changes after import: to change it, edit it as a draft and publish a new version.</p>
            </div>
            )}
            <dl className="kv">
              <dt>Design score</dt><dd><Score n={score(sel)} /></dd>
              <dt>Fingerprint</dt><dd className="mono ell" title={fp}>{fp.slice(0, 24)}…</dd>
              <dt>Operations</dt><dd>{a.ops.length}</dd>
            </dl>
          </div>
          <Card title="Design findings" count={fs.length || 'none'} className={fs.length ? 'findings' : undefined}>
            {fs.length ? fs.map((f, i) => (
              <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Chip cls="bad" mono>{f.rule}</Chip><span className="ell">{f.text}</span></div>
            )) : <Empty>No findings.</Empty>}
          </Card>
          {(sel.status === 'draft' || sel.testEvidence) && (
            <Card title="Publication tests" count={sel.testEvidence ? 'CI passed' : 'Blocked'}>
              {sel.testEvidence ? (
                <div className="stack" style={{ gap: 6 }}>
                  <span>{sel.testEvidence.owner_tests_passed}/{sel.testEvidence.owner_tests_total} owner tests passed · {sel.testEvidence.covered_operations.length} operations covered</span>
                  <span>{sel.testEvidence.consumer_tests_passed}/{sel.testEvidence.consumer_tests_total} consumer cases passed</span>
                  {sel.testEvidence.run_url && <a className="link" href={sel.testEvidence.run_url} target="_blank" rel="noreferrer">Open CI run</a>}
                </div>
              ) : <p className="help">Publishing is blocked until CI reports passing tests for every operation and every consumer case in its sample.</p>}
            </Card>
          )}
        </section>
      </div>
      <DraftsCard api={a} />
      <DeploymentsCard api={a} />
      <Card title="Compare contracts" action={a.versions.length > 1
        ? <Link className="btn sec sm" to={`${root}/compare?from=${compareFrom}&to=${sel.v}`}>Compare versions</Link>
        : <span className="help">Import another version to compare contracts.</span>}>
        {a.versions.length > 1 && (
          <div className="b row wrap"><span className="mono">{compareFrom}</span><span className="faint">→</span><span className="mono">{sel.v}</span><span className="muted">Review breaking and compatible changes before publishing.</span></div>
        )}
      </Card>
    </>
  )
}
