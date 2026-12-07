import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Card, Chip, Empty, Select, StatusChip } from '../components/ui'
import { ModalActions, closeModal, openModal } from '../components/overlay'
import { useCurrentUser } from '../auth/useCurrentUser'
import { useAddMember, useApis, useCreateTeam, useRemoveMember, useTeams, useUsers } from '../data/queries'
import { initials } from '../domain/format'
import { slugify } from '../domain/openapi'
import { Crumb } from '../layout/AppShell'
import { NotFound } from '../layout/ApiLayout'
import { Button, buttonClass } from '@martia_es/react'

function AddMember({ team, existing }: { team: string; existing: string[] }) {
  const add = useAddMember()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string>()
  const [role, setRole] = useState<'member' | 'owner'>('member')
  useEffect(() => { const t = setTimeout(() => setQ(search), 250); return () => clearTimeout(t) }, [search])
  const users = useUsers(q)
  const taken = new Set(existing)
  const people = (users.data ?? []).filter((p) => !taken.has(p.subject))
  const chosen = people.find((p) => p.subject === picked)
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Add team member</h3>
      <label className="f">Person<input className="martia-input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email" autoFocus /></label>
      <div role="listbox" aria-label="People" style={{ border: '1px solid var(--line2)', borderRadius: 3, maxHeight: 220, overflow: 'auto' }}>
        {users.isPending && <div className="muted small" style={{ padding: 12 }}>Loading…</div>}
        {users.isError && <div className="muted small" style={{ padding: 12 }}>Couldn’t load people.</div>}
        {users.data && !people.length && (
          <div className="muted small" style={{ padding: 12 }}>
            {q ? 'Nobody matches.' : 'Everyone who has signed in is already on this team. People show up here after their first sign-in.'}
          </div>
        )}
        {people.map((p) => (
          <button key={p.subject} role="option" aria-selected={p.subject === picked} className="tr hov" onClick={() => setPicked(p.subject)}
            style={{ gridTemplateColumns: 'auto minmax(0,1fr)', width: '100%', textAlign: 'left', background: p.subject === picked ? 'var(--chipbg)' : 'none', border: 0, cursor: 'pointer' }}>
            <span className="av">{initials(p.name)}</span>
            <span className="stack" style={{ minWidth: 0 }}><b className="ell">{p.name}</b>{p.email && <span className="muted small ell">{p.email}</span>}</span>
          </button>
        ))}
      </div>
      <label className="f">Role<Select className="input" value={role} onChange={(e) => setRole(e.target.value as 'member' | 'owner')}><option value="member">Member</option><option value="owner">Owner</option></Select></label>
      <ModalActions>
        <Button variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button  disabled={!chosen} onClick={() => { if (chosen) { add.mutate({ team, name: chosen.subject, role }); closeModal() } }}>{chosen ? `Add ${chosen.name}` : 'Add member'}</Button>
      </ModalActions>
    </>
  )
}

function NewTeam() {
  const create = useCreateTeam()
  const [name, setName] = useState('')
  const slug = slugify(name)
  return (
    <>
      <h3 style={{ fontSize: 16 }}>New team</h3>
      <label className="f">Name<input className="martia-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Platform" autoFocus /></label>
      <div className="muted">Slug: <code>{slug || '—'}</code></div>
      <ModalActions>
        <Button variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button  disabled={!slug} onClick={() => { create.mutate({ slug, name: name.trim() }); closeModal() }}>Create team</Button>
      </ModalActions>
    </>
  )
}

export default function Teams() {
  const { slug } = useParams()
  const teams = useTeams()
  const apis = useApis()
  const remove = useRemoveMember()
  const me = useCurrentUser()
  const team = teams.find((t) => t.slug === slug)

  if (slug && !team) return <NotFound what="team" />

  if (team) {
    const owned = apis.filter((a) => a.owner === team.slug)
    const owners = team.members.filter((m) => m.role === 'owner').length
    const isMe = (m: { subject?: string; name: string }) => !!me.subject && (m.subject ?? m.name) === me.subject
    // Mirrors the backend policy: with auth off there is no policy; otherwise admins and team owners manage members.
    const canManage = !me.signedIn || me.admin || team.members.some((m) => isMe(m) && m.role === 'owner')
    return (
      <>
        <Crumb items={[{ to: '/teams', label: 'Teams' }, { label: team.name }]} />
        <div className="ph wide">
          <div className="t"><div className="row wrap"><h1>{team.name}</h1><Chip mono>{team.slug}</Chip></div><div className="muted">Team workspace and API ownership.</div></div>
          <span className="sp" />{canManage && <Button  onClick={() => openModal(<AddMember team={team.slug} existing={team.members.map((m) => m.subject ?? m.name)} />)}>Add member</Button>}
        </div>
        <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
          <Card title="Members" count={team.members.length}>
            <div className="tr th" style={{ gridTemplateColumns: 'minmax(0,1fr) 100px 80px' }}><span>Person</span><span>Role</span><span /></div>
            {team.members.map((m, i) => (
              <div key={m.name} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) 100px 80px' }}>
                <div className="row"><span className="av">{initials(m.name)}</span><b>{m.name}</b></div><Chip>{m.role}</Chip>
                {(canManage || isMe(m)) ? <Button variant="ghost" size="sm" disabled={m.role === 'owner' && owners === 1} onClick={() => remove.mutate({ team: team.slug, index: i })}>{isMe(m) ? 'Leave' : 'Remove'}</Button> : <span />}
              </div>
            ))}
          </Card>
          <Card title="Owned APIs" count={owned.length}>
            {owned.map((a) => <Link key={a.slug} className="tr hov" to={`/apis/${a.slug}`} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>{a.name}<StatusChip status={a.status} /></Link>)}
            {!owned.length && <Empty>No APIs owned by this team.</Empty>}
          </Card>
        </div>
        <div className="row"><Link className={buttonClass({ variant: 'outline' })} to="/teams">All teams</Link></div>
      </>
    )
  }

  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'Teams' }]} />
      <div className="ph wide"><div className="t"><h1>Teams</h1><div className="muted">Manage team membership and API ownership.</div></div><span className="sp" /><Chip>{teams.length} teams</Chip><Button  style={{ marginLeft: 8 }} onClick={() => openModal(<NewTeam />)}>New team</Button></div>
      <div className="card martia-card martia-card--flush">
        <div className="tr th" style={{ gridTemplateColumns: 'minmax(0,1.4fr) 120px 100px' }}><span>Team</span><span>Members</span><span>APIs</span></div>
        {teams.map((t) => (
          <div key={t.slug} className="tr" style={{ gridTemplateColumns: 'minmax(0,1.4fr) 120px 100px' }}>
            <Link className="b" to={`/teams/${t.slug}`}>{t.name}</Link><span>{t.members.length} people</span><span>{apis.filter((a) => a.owner === t.slug).length}</span>
          </div>
        ))}
      </div>
    </>
  )
}
