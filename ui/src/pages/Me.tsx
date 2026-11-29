import { Link } from 'react-router-dom'
import { Banner, Card, Chip } from '../components/ui'
import { useTeams } from '../data/queries'
import { Crumb } from '../layout/AppShell'

const ME = 'Lena Fischer'

export default function Me() {
  const memberships = useTeams().filter((t) => t.members.some((m) => m.name === ME))
  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'My account' }]} />
      <div className="ph"><div className="t"><h1>My account</h1><div className="muted">Your identity and team access in the catalog.</div></div></div>
      <Card title="Profile"><div className="b row"><span className="av" style={{ width: 42, height: 42, fontSize: 14 }}>LF</span><div className="stack"><b>{ME}</b><span className="muted">lena.fischer · Platform user</span></div></div></Card>
      <Card title="Team memberships" count={memberships.length}>
        {memberships.map((t) => (
          <Link key={t.slug} className="tr hov" to={`/teams/${t.slug}`} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <span>{t.name}</span><Chip>{t.members.find((m) => m.name === ME)!.role}</Chip>
          </Link>
        ))}
      </Card>
      <section className="card pad"><div className="row"><div><h2>Migration actions</h2><p className="muted" style={{ marginTop: 5 }}>Review deprecated APIs used by your team.</p></div><span className="sp" /><Link className="btn pri" to="/migrations">Open migrations</Link></div></section>
      <Banner kind="info"><b>Local mock identity.</b> The real service uses OIDC sign-in and role-based access.</Banner>
    </>
  )
}
