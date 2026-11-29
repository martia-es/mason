import { Link, useOutletContext } from 'react-router-dom'
import { Card, Chip, Method, StatusChip } from '../../components/ui'
import { useAllVars, useBindings, useVars } from '../../data/queries'
import { resolveUrl, varsFor } from '../../domain/envs'
import { latestPub, shown } from '../../domain/rules'
import { bodyOf, descOf, paramsOf, respOf } from '../../domain/samples'
import type { Api } from '../../domain/types'
import { highlightJson } from '../../lib/html'

const Json = ({ json }: { json: unknown }) => <pre className="code" dangerouslySetInnerHTML={{ __html: highlightJson(json) }} />
const Label = ({ children }: { children: React.ReactNode }) => <div className="faint small b" style={{ marginBottom: 7 }}>{children}</div>

export default function Docs() {
  const a = useOutletContext<Api>()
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
          <h2>{a.name}</h2><p className="muted">{a.desc}</p>
        </section>
        {a.ops.map((o, i) => {
          const params = paramsOf(a, o), body = bodyOf(a, o), resp = respOf(a, o), d = descOf(a, o)
          return (
            <Card key={i} title={<><Method m={o.method} /><span className="mono">{o.path}</span></>} action={o.stream ? <Chip>SSE</Chip> : undefined}>
              <div className="b stack" style={{ gap: 14 }}>
                {o.summary && <h3>{o.summary}</h3>}
                {d && <p className="muted">{d.text}</p>}
                {params.length > 0 && (
                  <div><Label>Parameters</Label>
                    <div className="card">
                      <div className="tr th" style={{ gridTemplateColumns: '130px 90px 1fr' }}><span>Name</span><span>Location</span><span>Type</span></div>
                      {params.map((p) => (
                        <div key={p.name} className="tr" style={{ gridTemplateColumns: '130px 90px 1fr' }}>
                          <span className="mono">{p.name}</span><span>{p.loc}{p.req ? ' · required' : ''}</span><span className="muted">{p.type}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {body && <div><Label>Request body</Label><Json json={body.json} /></div>}
                <div><Label>Successful response · {resp.ok}</Label><Json json={resp.json} /></div>
                <div className="row"><Link className="btn ghost sm" to={`${root}/try?sel=${a.slug}:${i}`}>Open in console →</Link></div>
              </div>
            </Card>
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
