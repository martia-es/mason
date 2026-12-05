import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { Card, Chip, Icon, Method, StatusChip } from '../../components/ui'
import { useAllVars, useBindings, useVars } from '../../data/queries'
import { resolveUrl, varsFor } from '../../domain/envs'
import { latestPub, shown } from '../../domain/rules'
import type { Api } from '../../domain/types'
import InlineTry from '../../features/console/InlineTry'
import { OperationDocs } from '../../features/console/OperationDocs'
import { Markdown } from '../../lib/Markdown'

export default function Docs() {
  const a = useOutletContext<Api>()
  const [trying, setTrying] = useState<number | null>(null)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const v = latestPub(a) ?? shown(a)
  const env = useBindings(a.slug)[0]
  const shared = useAllVars()['*'] ?? []
  const own = useVars(a.slug)
  const base = env ? resolveUrl(env.url, env.name, varsFor(shared, own)) : ''
  const root = `/apis/${a.slug}`

  return (
    <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 300px' }}>
      <div className="stack" style={{ gap: 14 }}>
        <section className="card pad stack" style={{ gap: 12 }}>
          <div className="row wrap">
            <Chip>OpenAPI 3.1</Chip><Chip>Version <span className="mono">{v.v}</span></Chip><StatusChip status={v.status} />
            <span className="sp" /><Link className="btn sec sm" to={`${root}/try`}>Try an endpoint</Link>
          </div>
          <h2>{a.name}</h2><div className="muted"><Markdown text={a.desc} /></div>
        </section>
        {a.ops.map((o, i) => {
          return (
            <div key={i}>
              <Card className="docs-operation" title={<><button className="docs-op-toggle" aria-label={`${expanded.has(i) ? 'Collapse' : 'Expand'} ${o.method} ${o.path}`} aria-expanded={expanded.has(i)} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(i)) next.delete(i); else next.add(i); return next })}><Icon.chevron /></button><Method m={o.method} /><span className="mono">{o.path}</span></>} action={o.stream ? <Chip>SSE</Chip> : undefined}>
                {expanded.has(i) && <div className="b stack" style={{ gap: 14 }}>
                  <OperationDocs a={a} o={o} />
                <div className="row">
                  <button className={trying === i ? 'btn dark sm' : 'btn pri sm'} aria-expanded={trying === i} onClick={() => setTrying(trying === i ? null : i)}>{trying === i ? 'Close' : 'Try it'}</button>
                  <Link className="btn ghost sm" to={`${root}/try?sel=${a.slug}:${i}`}>Open in console →</Link>
                </div>
                {trying === i && <InlineTry h={{ a, o, i, v }} />}
                </div>}
              </Card>
            </div>
          )
        })}
      </div>
      <aside className="stack" style={{ gap: 14 }}>
        <Card title="Authentication"><div className="b stack" style={{ gap: 8 }}>
          {a.auth.map((x) => <div key={x} className="row"><Chip mono>{x}</Chip><span className="muted">Declared in the contract</span></div>)}
        </div></Card>
        <Card title="Base URL"><div className="b stack" style={{ gap: 8 }}>
          <span className="mono ell">{base || 'Set up an environment to configure a base URL'}</span>
          <Link to={`${root}/environments`} className="btn ghost sm">Manage environments →</Link>
        </div></Card>
        <Card title="Versions">
          {a.versions.map((x) => <Link key={x.v} className="tr hov" to={`${root}/versions`} style={{ gridTemplateColumns: '70px 1fr' }}>{x.v}<StatusChip status={x.status} /></Link>)}
        </Card>
      </aside>
    </div>
  )
}
