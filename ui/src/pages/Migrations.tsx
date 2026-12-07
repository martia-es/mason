import { Link, useSearchParams } from 'react-router-dom'
import { Banner, Card, Select, StatusChip } from '../components/ui'
import { useApis, useDeps, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { useCurrentUser } from '../auth/useCurrentUser'
import { Crumb } from '../layout/AppShell'
import { buttonClass } from '@martia_es/react'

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

  const teamName = teams.find((t) => t.slug === team)?.name ?? team
  const teamDeps = deps
    .map((d) => ({ ...d, targetSlug: d.target, consumer: find(d.api), target: find(d.target) }))
    .filter((d) => d.consumer?.owner === team)
  const rows = teamDeps.filter((d) => d.target && ['deprecated', 'retired'].includes(d.target.status))

  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'Migrations' }]} />
      <div className="ph wide">
        <div className="t"><h1>Migration plan</h1><div className="muted">Warns you when an API your team depends on is being retired, so you can move to its replacement before the sunset date.</div></div>
        <span className="sp" />
        <label className="f" style={{ minWidth: 190 }}>Team
          <Select className="input" value={team} onChange={(e) => setParams({ team: e.target.value }, { replace: true })}>{teams.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}</Select>
        </label>
      </div>
      {rows.length > 0 ? (
        <>
          <Banner kind="warn"><b>{rows.length === 1 ? '1 dependency is' : `${rows.length} dependencies are`} being retired.</b> Each keeps working until its sunset date. Move your API to the replacement before then, and contact the owning team if the date or replacement is missing.</Banner>
          <Card title="Action needed" count={rows.length}>
            <div className="tr th" style={{ gridTemplateColumns: cols }}><span>Your API</span><span>Depends on (deprecated)</span><span>Stops working</span><span>Move to</span><span>Ask</span></div>
            {rows.map((d) => {
              const plan = d.target!.versions.find((v) => v.sunset || v.successor)
              return (
                <div key={d.api + d.target!.slug} className="tr" style={{ gridTemplateColumns: cols }}>
                  <Link to={`/apis/${d.api}`} className="b">{d.consumer!.name}</Link>
                  <Link to={`/apis/${d.target!.slug}`} className="row"><span>{d.target!.name}</span><StatusChip status={d.target!.status} /></Link>
                  <span className="mono">{plan?.sunset || <span className="muted">Not set</span>}</span>
                  {plan?.successor ? <Link to={`/apis/${d.target!.slug}/versions?v=${plan.successor}`}>{d.target!.name} · {plan.successor}</Link> : <span className="muted">Not set</span>}
                  <Link to={`/teams/${d.target!.owner}`}>{DEPT[d.target!.owner] ?? d.target!.owner}</Link>
                </div>
              )
            })}
          </Card>
        </>
      ) : (
        <Banner><b>All good.</b> {teamDeps.length
          ? `No API that ${teamName} uses is deprecated. Nothing to do.`
          : `${teamName} has not declared any dependencies yet, so there is nothing to watch.`}</Banner>
      )}
      <Card title={`What ${teamName} depends on`} count={teamDeps.length} action={<Link to="/catalog" className={buttonClass({ variant: 'ghost', size: 'sm' })}>Open catalog</Link>}>
        <p className="muted" style={{ margin: 0, padding: '0 22px 14px' }}>APIs owned by {teamName} and the external APIs they call. If any of those gets deprecated, it shows up above. To add one, open your API and go to its <b>Dependencies</b> tab.</p>
        {teamDeps.length > 0 && <div className="tr th" style={{ gridTemplateColumns: '1fr 1fr auto' }}><span>Your API</span><span>Uses</span><span>Status</span></div>}
        {teamDeps.map((d) => (
          <Link key={d.api + d.targetSlug} className="tr hov" to={`/apis/${d.api}/dependencies`} style={{ gridTemplateColumns: '1fr 1fr auto' }}>
            <span>{d.consumer?.name ?? d.api}</span><span>{d.target?.name ?? d.targetSlug}</span>
            {d.target ? <StatusChip status={d.target.status} /> : <span />}
          </Link>
        ))}
      </Card>
    </>
  )
}
