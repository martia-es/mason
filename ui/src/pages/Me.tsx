import { Link } from 'react-router-dom'
import { useCurrentUser } from '../auth/useCurrentUser'
import { Banner, Card, Chip } from '../components/ui'
import { useTeams } from '../data/queries'
import { Crumb } from '../layout/AppShell'
import { Button, buttonClass } from '@martia_es/react'

export default function Me() {
  const me = useCurrentUser()
  const mine = (m: { name: string; subject?: string }) => (me.subject ? m.subject === me.subject : m.name === me.name)
  const memberships = useTeams().filter((t) => t.members.some(mine))
  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'My account' }]} />
      <div className="ph"><div className="t"><h1>My account</h1><div className="muted">Your identity and team access in the catalog.</div></div></div>
      <Card title="Profile"><div className="b row"><span className="av" style={{ width: 42, height: 42, fontSize: 14 }}>{me.initials}</span><div className="stack"><b>{me.name}</b><span className="muted">{me.handle} · {me.admin ? 'Platform admin' : 'Platform user'}</span></div>{me.signOut && <><span className="sp" /><Button variant="outline" size="sm" onClick={me.signOut}>Sign out</Button></>}</div></Card>
      <Card title="Team memberships" count={memberships.length}>
        {memberships.map((t) => (
          <Link key={t.slug} className="tr hov" to={`/teams/${t.slug}`} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
            <span>{t.name}</span><Chip>{t.members.find(mine)!.role}</Chip>
          </Link>
        ))}
      </Card>
      <section className="card martia-card martia-card--flush pad"><div className="row"><div><h2>Migration actions</h2><p className="muted" style={{ marginTop: 5 }}>Review deprecated APIs used by your team.</p></div><span className="sp" /><Link className={buttonClass({ variant: 'primary' })} to="/migrations">Open migrations</Link></div></section>
      {!me.signedIn && <Banner kind="info"><b>Local mock identity.</b> The real service uses OIDC sign-in and role-based access.</Banner>}
    </>
  )
}
