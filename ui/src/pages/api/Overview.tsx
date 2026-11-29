import { Link, useOutletContext } from 'react-router-dom'
import { Card, Empty, Method, Score, StatusChip, Chip } from '../../components/ui'
import { useBindings, useDeps, useApis } from '../../data/queries'
import { DEPT, PEOPLE } from '../../data/seed'
import { sha, tone } from '../../domain/format'
import { bindingStatus } from '../../domain/envs'
import { findings, score, shown } from '../../domain/rules'
import type { Api } from '../../domain/types'

const cols = '56px minmax(0,1.4fr) minmax(0,1.6fr) 90px'

export default function Overview() {
  const a = useOutletContext<Api>()
  const apis = useApis()
  const deps = useDeps().filter((d) => d.api === a.slug)
  const bindings = useBindings(a.slug)
  const v = shown(a)
  const fs = findings(a, v)
  const base = `/apis/${a.slug}`
  const fp = sha(a.slug, v.v)

  return (
    <>
      <p className="lead">{a.desc}</p>
      <section className="card api-start" aria-label="Start here">
        <Link to={`${base}/docs`}><span className="step">01 · UNDERSTAND</span><b>Read the docs →</b><small>Review operations, parameters and response examples.</small></Link>
        <Link to={`${base}/try`}><span className="step">02 · TRY</span><b>Try an endpoint →</b><small>Choose an environment, configure inputs and send a request.</small></Link>
        <Link to={`${base}/versions`}><span className="step">03 · TRACK</span><b>Review versions →</b><small>Check lifecycle status, quality and contract changes.</small></Link>
      </section>
      <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 320px' }}>
        <div className="stack" style={{ gap: 14, minWidth: 0 }}>
          <Card title="Operations" count={a.ops.length} action={<Link className="btn ghost sm" to={`${base}/try`}>See all operations →</Link>}>
            <div className="tr th" style={{ gridTemplateColumns: cols }}><span>Method</span><span>Path</span><span>Summary</span><span>Auth</span></div>
            {a.ops.slice(0, 4).map((o, i) => (
              <Link key={i} className="tr" to={`${base}/try?sel=${a.slug}:${i}`} style={{ gridTemplateColumns: cols }}>
                <Method m={o.method} />
                <span className="mono ell">{o.path}</span>
                <span className="ell">{o.summary || <span className="faint">No summary</span>}{o.stream && <> <Chip cls="c-sky">stream</Chip></>}</span>
                <span className="row" style={{ gap: 4 }}>{a.auth.map((x) => <Chip key={x} cls="c-grey" mono>{x}</Chip>)}</span>
              </Link>
            ))}
          </Card>
          <Card
            title="Design findings"
            className={fs.length ? 'findings' : undefined}
            count={fs.length ? `${fs.length} to review` : 'none'}
            action={<span className="faint small" style={{ fontWeight: 500 }}>linter, version {v.v}</span>}
          >
            {fs.length ? fs.map((f, i) => (
              <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}>
                <Chip cls="bad" mono>{f.rule}</Chip><span className="ell">{f.text}</span>
              </div>
            )) : <Empty>No findings. This contract follows every design rule.</Empty>}
          </Card>
        </div>
        <aside className="stack" style={{ gap: 14 }}>
          <Card title="Details">
            <div className="b">
              <dl className="kv">
                <dt>Department</dt><dd>{DEPT[a.owner] ?? a.owner}</dd>
                <dt>People</dt><dd>{(PEOPLE[a.slug] ?? []).join(', ') || '—'}</dd>
                <dt>Owner team</dt><dd className="mono"><Link to={`/teams/${a.owner}`} style={{ textDecoration: 'underline' }}>{a.owner}</Link></dd>
                <dt>Repository</dt><dd className="ell">{a.repoUrl ? <a href={a.repoUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>{a.repoUrl}</a> : '—'}</dd>
                <dt>Slug</dt><dd className="mono">{a.slug}</dd>
                <dt>Version shown</dt><dd><span className="mono">{v.v}</span> <StatusChip status={v.status} /></dd>
                <dt>Fingerprint</dt><dd className="mono">{fp.slice(0, 8)}…{fp.slice(-4)}</dd>
                <dt>Design score</dt><dd><Score n={score(v)} /></dd>
              </dl>
            </div>
          </Card>
          <Card title="Environments" action={<Link className="btn ghost sm" to={`${base}/environments`}>Manage</Link>}>
            {bindings.length ? bindings.map((e) => (
              <div key={e.name} className="tr hov" style={{ gridTemplateColumns: '62px minmax(0,1fr) auto' }}>
                <b className="mono">{e.name}</b>
                <span className="mono ell muted">{e.url.replace(/^https?:\/\//, '')}</span>
                {bindingStatus(a, e).k === 'gap' ? <span className="chip dot c-rose">No credentials</span> : <span className="chip dot c-mint">Ready</span>}
              </div>
            )) : <Empty>No environments yet. Set one up to test this API.</Empty>}
          </Card>
          <Card title="Versions" action={<Link className="btn ghost sm" to={`${base}/versions`}>All</Link>}>
            {a.versions.map((x) => (
              <div key={x.v} className="tr hov" style={{ gridTemplateColumns: '60px minmax(0,1fr) auto' }}>
                <b className="mono">{x.v}</b><StatusChip status={x.status} /><span className="faint">{x.age}</span>
              </div>
            ))}
          </Card>
          <Card title="Dependencies" action={<Link className="btn ghost sm" to={`${base}/dependencies`}>Manage</Link>}>
            {deps.length ? deps.map((d) => (
              <Link key={d.target} className="tr hov" to={`/apis/${d.target}`} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
                <span>{apis.find((x) => x.slug === d.target)?.name ?? d.target}</span><span className="faint">depends on →</span>
              </Link>
            )) : <Empty>No dependencies declared.</Empty>}
          </Card>
        </aside>
      </div>
    </>
  )
}
