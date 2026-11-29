import { Link, useSearchParams } from 'react-router-dom'
import { Banner, Card, Chip, StatusChip } from '../components/ui'
import { useApis, useDeps, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { useCurrentUser } from '../auth/useCurrentUser'
import { Crumb } from '../layout/AppShell'

const cols = 'minmax(0,1.15fr) minmax(0,1.15fr) 130px 140px minmax(0,1fr)'

export default function Migrations() {
  const apis = useApis()
  const deps = useDeps()
  const teams = useTeams()
  const [params, setParams] = useSearchParams()
  const me = useCurrentUser()
  const mine = teams.filter((t) => t.members.some((m) => (me.subject ? m.subject === me.subject : m.name === me.name)))
  const team = params.get('team') ?? (mine[0] ?? teams[0])?.slug ?? ''
  const find = (slug: string) => apis.find((a) => a.slug === slug)

  const rows = deps
    .map((d) => ({ ...d, consumer: find(d.api), target: find(d.target) }))
    .filter((d) => d.consumer && d.target && d.consumer.owner === team && ['deprecated', 'retired'].includes(d.target.status))

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Migrations' }]} />
      <div className="ph wide">
        <div className="t"><h1>Migration plan</h1><div className="muted">APIs your team uses that are deprecated or retired. Contact the owning team before the sunset date.</div></div>
        <span className="sp" />
        <label className="f" style={{ minWidth: 190 }}>Team
          <select className="input" value={team} onChange={(e) => setParams({ team: e.target.value }, { replace: true })}>{teams.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}</select>
        </label>
        <Chip>{rows.length} to review</Chip>
      </div>
      <Banner kind="warn"><b>Confirm the sunset date and replacement.</b> The deprecated API keeps working until its published sunset date. Contact its owner if either detail is missing.</Banner>
      <section className="card">
        <div className="tr th" style={{ gridTemplateColumns: cols }}><span>Your API</span><span>Deprecated dependency</span><span>Sunset</span><span>Replacement</span><span>Owner</span></div>
        {rows.map((d) => {
          const plan = d.target!.versions.find((v) => v.sunset || v.successor)
          return (
            <div key={d.api + d.target!.slug} className="tr" style={{ gridTemplateColumns: cols }}>
              <Link to={`/apis/${d.api}`} className="b">{d.consumer!.name}</Link>
              <Link to={`/apis/${d.target!.slug}`} className="row"><span>{d.target!.name}</span><StatusChip status={d.target!.status} /></Link>
              <span className="mono">{plan?.sunset || 'Not set'}</span>
              {plan?.successor ? <Link to={`/apis/${d.target!.slug}/versions?v=${plan.successor}`}>{d.target!.name} · {plan.successor}</Link> : <span className="muted">Replacement not set</span>}
              <Link to={`/teams/${d.target!.owner}`}>{DEPT[d.target!.owner] ?? d.target!.owner}</Link>
            </div>
          )
        })}
        {!rows.length && <div className="empty"><h3>No migrations to plan.</h3><p className="muted">Your API dependencies do not include deprecated services.</p></div>}
      </section>
      <Card title="All declared dependencies" action={<Link to="/" className="btn ghost sm">Open catalog</Link>}>
        {deps.map((d) => (
          <Link key={d.api + d.target} className="tr hov" to={`/apis/${d.api}/dependencies`} style={{ gridTemplateColumns: '1fr auto 1fr' }}>
            <span>{find(d.api)?.name ?? d.api}</span><span className="faint">depends on →</span><span>{find(d.target)?.name ?? d.target}</span>
          </Link>
        ))}
      </Card>
    </>
  )
}
