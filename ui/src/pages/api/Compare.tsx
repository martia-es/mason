import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { Banner, Card, Chip, Select } from '../../components/ui'
import type { Api } from '../../domain/types'

export default function Compare() {
  const a = useOutletContext<Api>()
  const [params, setParams] = useSearchParams()
  const versions = a.versions.map((v) => v.v)
  const from = params.get('from') ?? versions[1] ?? versions[0]
  const to = params.get('to') ?? versions[0]
  const read = a.ops.find((o) => o.method === 'GET') ?? a.ops[0]
  const write = a.ops.find((o) => ['POST', 'PUT', 'PATCH'].includes(o.method)) ?? a.ops[0]
  const changes = [
    { kind: 'Breaking', where: `${read.method} ${read.path} · response 200`, what: 'A response property was removed.' },
    { kind: 'Compatible', where: `${write.method} ${write.path} · request body`, what: 'An optional property was added.' },
  ]
  const set = (k: 'from' | 'to', v: string) => setParams({ from, to, [k]: v }, { replace: true })
  const select = (k: 'from' | 'to', value: string) => (
    <Select className="input mono" value={value} onChange={(e) => set(k, e.target.value)}>{versions.map((v) => <option key={v}>{v}</option>)}</Select>
  )

  return (
    <>
      <div className="ph">
        <div className="t"><h2>Contract comparison</h2><div className="muted">Review the semantic changes between two imported versions.</div></div>
        <span className="sp" /><Link className="btn sec" to={`/apis/${a.slug}/versions`}>Back to versions</Link>
      </div>
      <section className="card pad">
        <div className="row wrap" style={{ gap: 12 }}>
          <label className="f" style={{ minWidth: 190 }}>From{select('from', from)}</label>
          <span className="faint" style={{ paddingTop: 22 }}>→</span>
          <label className="f" style={{ minWidth: 190 }}>To{select('to', to)}</label>
          <span className="sp" /><Chip>Semantic diff</Chip>
        </div>
      </section>
      <div className="row two" style={{ gap: 14, alignItems: 'stretch', display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
        <Card title={<>{from}<span className="faint">→</span>{to}</>} action={<Chip cls="c-rose">1 breaking</Chip>}>
          {changes.map((c) => (
            <div key={c.kind} className="tr" style={{ gridTemplateColumns: '110px minmax(0,1fr)' }}>
              <Chip cls={c.kind === 'Breaking' ? 'c-rose' : 'c-mint'}>{c.kind}</Chip>
              <div><div className="mono">{c.where}</div><div className="muted">{c.what}</div></div>
            </div>
          ))}
        </Card>
        <Card title="Publish check">
          <div className="b stack" style={{ gap: 12 }}>
            <Banner kind="warn"><b>Major version required.</b> This comparison includes a breaking change. Publish it as the next major version.</Banner>
            <Link className="btn sec" to={`/apis/${a.slug}/versions`}>Review lifecycle →</Link>
          </div>
        </Card>
      </div>
    </>
  )
}
