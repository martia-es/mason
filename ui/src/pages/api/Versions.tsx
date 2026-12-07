import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { Card, Chip, Empty, Score, StatusChip, cx } from '../../components/ui'
import { openModal } from '../../components/overlay'
import { StatusDialog } from '../../components/StatusDialog'
import { sha } from '../../domain/format'
import { NEXT, NEXT_VERB, STATUS, STATUS_ORDER, findings, score } from '../../domain/rules'
import type { Api } from '../../domain/types'
import { ContractDiff } from '../../features/evolution/ContractDiff'
import { DeploymentsCard, DraftsCard, EditContractButton } from '../../features/evolution/EvolutionPanels'
import { Button, buttonClass } from '@martia_es/react'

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
    <div className="vers">
      <DraftsCard api={a} />
      <DeploymentsCard api={a} />
      <div className="vers__grid">
        <section className="vers__list" aria-label="Version history">
          <div className="vers__lh"><h3>History</h3><span className="small faint">{a.versions.length} {a.versions.length === 1 ? 'version' : 'versions'}</span></div>
          {a.versions.map((x) => {
            const ev = x.testEvidence
            return (
              <button key={x.v} className={cx('vcard', x.v === sel.v && 'on')} aria-pressed={x.v === sel.v} onClick={() => setParams({ v: x.v }, { replace: true })}>
                <span className="vcard__top"><b className="mono">{x.v}</b>{first ? <span className="faint small">Unpublished</span> : <StatusChip status={x.status} />}<span className="sp" /><span className="small faint">{x.age}</span></span>
                <span className="vcard__meta">
                  <span>Design <Score n={score(x)} /></span>
                  <span>{ev ? `Tests ${ev.owner_tests_passed}/${ev.owner_tests_total} · ${ev.consumer_tests_passed}/${ev.consumer_tests_total}` : 'No CI evidence'}</span>
                  {x.sunset && <span className="warn-text">Sunset {x.sunset}</span>}
                </span>
              </button>
            )
          })}
          <p className="help" style={{ padding: '4px 2px' }}>Importing a contract with an existing version number is refused. Change <span className="mono">info.version</span> to add a new one.</p>
        </section>
        <section className="stack" style={{ gap: 14, minWidth: 0 }}>
          <div className="card martia-card martia-card--flush pad stack" style={{ gap: 14 }}>
            <div className="row wrap">
              <h2 className="mono" style={{ fontSize: 22 }}>{sel.v}</h2>{!first && <StatusChip status={sel.status} />}<span className="sp" />
              <Link className={buttonClass({ variant: 'outline', size: 'sm' })} to={`${root}/try?v=${sel.v}`}>Preview endpoints</Link>
              <EditContractButton api={a} version={sel} />
              {nx && !first && <Button size="sm" onClick={() => openModal(<StatusDialog api={a} version={sel} />)}>{NEXT_VERB[nx]}…</Button>}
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
                <div className="stack b" style={{ gap: 6, padding: '0 22px 20px' }}>
                  <span>{sel.testEvidence.owner_tests_passed}/{sel.testEvidence.owner_tests_total} owner tests passed · {sel.testEvidence.covered_operations.length} operations covered</span>
                  <span>{sel.testEvidence.consumer_tests_passed}/{sel.testEvidence.consumer_tests_total} consumer cases passed</span>
                  {sel.testEvidence.run_url && <a className="link" href={sel.testEvidence.run_url} target="_blank" rel="noreferrer">Open CI run</a>}
                </div>
              ) : <p className="help" style={{ padding: '0 22px 20px' }}>Publishing is blocked until CI reports passing tests for every operation and every consumer case in its sample.</p>}
            </Card>
          )}
        </section>
      </div>
      <Card title="Compare contracts" action={a.versions.length > 1
        ? <Link className={buttonClass({ variant: 'outline', size: 'sm' })} to={`${root}/compare?from=${compareFrom}&to=${sel.v}`}>Compare versions</Link>
        : <span className="help">Import another version to compare contracts.</span>}>
        {a.versions.length > 1 && (
          <div className="b row wrap"><span className="mono">{compareFrom}</span><span className="faint">→</span><span className="mono">{sel.v}</span><span className="muted">Review breaking and compatible changes before publishing.</span></div>
        )}
      </Card>
      {a.versions.length > 1 && <ContractDiff key={sel.v} api={a} from={compareFrom} to={sel.v} />}
    </div>
  )
}
