import { useState } from 'react'
import { Banner, Method, cx } from '../components/ui'
import { useAudit } from '../data/queries'
import { OUT } from '../domain/outcomes'
import type { Outcome } from '../domain/types'
import { Crumb } from '../layout/AppShell'

const FILTERS: [string, string, Outcome[] | null][] = [
  ['all', 'All', null],
  ['ok', 'Succeeded', ['ok']],
  ['refused', 'Refused', ['rejected', 'blocked', 'rate_limited', 'disabled']],
  ['failed', 'Failed', ['upstream_error', 'unavailable']],
]
const cols = '80px 130px minmax(0,2fr) 130px 70px 80px 100px'

export default function Audit() {
  const events = useAudit()
  const [filter, setFilter] = useState('all')
  const allowed = FILTERS.find((f) => f[0] === filter)![2]
  const rows = allowed ? events.filter((e) => allowed.includes(e.outcome)) : events

  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'Audit' }]} />
      <div className="ph wide"><div className="t"><h1>Audit log</h1><div className="muted" style={{ maxWidth: 720 }}>Every request sent through the test console, including the ones that were refused. It records what happened, never what was sent: no bodies, headers, query values or secrets.</div></div></div>
      <div className="row wrap">
        <div className="seg martia-seg" role="group" aria-label="Result">{FILTERS.map(([k, l]) => <button key={k} className={cx('martia-seg__item', filter === k && 'on')} onClick={() => setFilter(k)}>{l}</button>)}</div>
        <span className="sp" /><span className="muted">{rows.length} events · newest first</span>
      </div>
      <div className="card martia-card martia-card--flush">
        <div className="tr th" style={{ gridTemplateColumns: cols }}><span>When</span><span>Result</span><span>Operation</span><span>API</span><span>Env</span><span>Status</span><span>Who</span></div>
        {rows.map((e, i) => (
          <div key={i} className="tr hov" style={{ gridTemplateColumns: cols }}>
            <span className="mono">{e.t}</span>
            <span><span className={cx('chip st', OUT[e.outcome][1])}>{OUT[e.outcome][0]}</span></span>
            <span className="row" style={{ gap: 8, minWidth: 0 }}><Method m={e.method} /><span className="mono ell">{e.path}</span></span>
            <span className="ell">{e.slug} <span className="mono faint">{e.v}</span></span>
            <span className="mono">{e.env}</span><span className="mono">{e.status ?? '—'}</span><span className="mono faint">{e.who}</span>
          </div>
        ))}
        {!rows.length && <div className="empty martia-empty"><h3>No events.</h3></div>}
      </div>
      <Banner kind="info"><b>These are local mock events.</b> The service audit records the authenticated user. Paths are the contract’s templates, such as <span className="mono">/payments/{'{id}'}</span>, never the real values you sent.</Banner>
    </>
  )
}
