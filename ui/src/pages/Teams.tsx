import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Card, Chip, Empty, StatusChip } from '../components/ui'
import { ModalActions, closeModal, openModal } from '../components/overlay'
import { useAddMember, useApis, useCreateTeam, usePolicies, useRemoveMember, useTeams } from '../data/queries'
import { initials } from '../domain/format'
import { slugify } from '../domain/openapi'
import { Crumb } from '../layout/AppShell'
import { NotFound } from '../layout/ApiLayout'

function AddMember({ team }: { team: string }) {
  const add = useAddMember()
  const [name, setName] = useState('')
  const [role, setRole] = useState<'member' | 'owner'>('member')
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Add team member</h3>
      <label className="f">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoFocus /></label>
      <label className="f">Role<select className="input" value={role} onChange={(e) => setRole(e.target.value as 'member' | 'owner')}><option value="member">Member</option><option value="owner">Owner</option></select></label>
      <ModalActions>
        <button className="btn ghost" onClick={closeModal}>Cancel</button>
        <button className="btn pri" onClick={() => { if (name.trim()) { add.mutate({ team, name: name.trim(), role }); closeModal() } }}>Add member</button>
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
      <label className="f">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Platform" autoFocus /></label>
      <div className="muted">Slug: <code>{slug || '—'}</code></div>
      <ModalActions>
        <button className="btn ghost" onClick={closeModal}>Cancel</button>
        <button className="btn pri" disabled={!slug} onClick={() => { create.mutate({ slug, name: name.trim() }); closeModal() }}>Create team</button>
      </ModalActions>
    </>
  )
}

export default function Teams() {
  const { slug } = useParams()
  const teams = useTeams()
  const apis = useApis()
  const policies = usePolicies()
  const remove = useRemoveMember()
  const team = teams.find((t) => t.slug === slug)

  if (slug && !team) return <NotFound what="team" />

  if (team) {
    const owned = apis.filter((a) => a.owner === team.slug)
    const owners = team.members.filter((m) => m.role === 'owner').length
    return (
      <>
        <Crumb items={[{ to: '/teams', label: 'Teams' }, { label: team.name }]} />
        <div className="ph wide">
          <div className="t"><div className="row wrap"><h1>{team.name}</h1><Chip mono>{team.slug}</Chip></div><div className="muted">Team workspace and API ownership.</div></div>
          <span className="sp" /><button className="btn pri" onClick={() => openModal(<AddMember team={team.slug} />)}>Add member</button>
        </div>
        <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
          <Card title="Members" count={team.members.length}>
            <div className="tr th" style={{ gridTemplateColumns: 'minmax(0,1fr) 100px 80px' }}><span>Person</span><span>Role</span><span /></div>
            {team.members.map((m, i) => (
              <div key={m.name} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) 100px 80px' }}>
                <div className="row"><span className="av">{initials(m.name)}</span><b>{m.name}</b></div><Chip>{m.role}</Chip>
                <button className="btn ghost sm" disabled={m.role === 'owner' && owners === 1} onClick={() => remove.mutate({ team: team.slug, index: i })}>Remove</button>
              </div>
            ))}
          </Card>
          <Card title="Owned APIs" count={owned.length}>
            {owned.map((a) => <Link key={a.slug} className="tr hov" to={`/apis/${a.slug}`} style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>{a.name}<StatusChip status={a.status} /></Link>)}
            {!owned.length && <Empty>No APIs owned by this team.</Empty>}
          </Card>
        </div>
        <div className="row"><Link className="btn sec" to="/teams">All teams</Link><Link className="btn ghost" to={`/policies?team=${team.slug}`}>View team policies →</Link></div>
      </>
    )
  }

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Teams' }]} />
      <div className="ph wide"><div className="t"><h1>Teams</h1><div className="muted">Manage team membership, ownership and policy settings.</div></div><span className="sp" /><Chip>{teams.length} teams</Chip><button className="btn pri" style={{ marginLeft: 8 }} onClick={() => openModal(<NewTeam />)}>New team</button></div>
      <div className="card">
        <div className="tr th" style={{ gridTemplateColumns: 'minmax(0,1.4fr) 120px 100px minmax(0,1fr)' }}><span>Team</span><span>Members</span><span>APIs</span><span>Policy</span></div>
        {teams.map((t) => (
          <div key={t.slug} className="tr" style={{ gridTemplateColumns: 'minmax(0,1.4fr) 120px 100px minmax(0,1fr)' }}>
            <Link className="b" to={`/teams/${t.slug}`}>{t.name}</Link><span>{t.members.length} people</span><span>{apis.filter((a) => a.owner === t.slug).length}</span>
            <Link className="muted" to={`/policies?team=${t.slug}`}>{policies[t.slug] ? 'Custom policy' : 'Default policy'} →</Link>
          </div>
        ))}
      </div>
    </>
  )
}
