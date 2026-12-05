import { useMemo, useRef } from 'react'
import { Link, NavLink, useSearchParams } from 'react-router-dom'
import { Icon, StatusChip, cx } from '../components/ui'
import { Picker } from '../components/Picker'
import { toast } from '../components/overlay'
import { useApis, useDeletedApis, useRestoreApi, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { hash, initials, updatedOn } from '../domain/format'
import { STATUS } from '../domain/rules'
import type { Api, Status, Team } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { useHotkey } from '../lib/hooks'

/** The people behind an API are the members of its owner team, owners first. */
const peopleOf = (t?: Team) =>
  [...(t?.members ?? [])].sort((x, y) => Number(y.role === 'owner') - Number(x.role === 'owner')).map((m) => m.name)
const teamName = (slug: string, t?: Team) => t?.name ?? DEPT[slug] ?? slug

function ApiCard({ a, team }: { a: Api; team?: Team }) {
  const off = a.status === 'deprecated' || a.status === 'retired'
  const ppl = peopleOf(team)
  return (
    <article className={cx('gcard', off && 'off')}>
      <h3><Link className="stretch" to={`/apis/${a.slug}`}>{a.name}</Link></h3>
      <p>{a.desc}</p>
      <div className="gresp">
        <span className="avs">
          {ppl.slice(0, 3).map((n) => <span key={n} className={`av t${hash(n) % 4}`} title={n}>{initials(n)}</span>)}
        </span>
        <div className="stack" style={{ minWidth: 0, lineHeight: 1.4 }}>
          <span className="ell" style={{ fontWeight: 500 }}>{ppl.join(', ') || 'No people assigned'}</span>
          <span className="faint small ell">{teamName(a.owner, team)} department</span>
        </div>
      </div>
      <div className="gfoot">
        <StatusChip status={a.status} />
        <span className="upd">Updated {updatedOn(a)}</span>
      </div>
    </article>
  )
}

function Trash() {
  const gone = useDeletedApis()
  const restore = useRestoreApi()
  if (!gone.length) return <div className="card"><div className="empty"><h3>Nothing deleted.</h3><p className="muted">Deleted APIs show up here and can be restored.</p></div></div>
  return (
    <div className="card">
      {gone.map((a) => (
        <div key={a.slug} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
          <span className="stack" style={{ gap: 2, minWidth: 0 }}>
            <b className="ell">{a.name}</b>
            <span className="faint small ell"><span className="mono">{a.slug}</span> · deleted {a.deleted ? new Date(a.deleted.at).toLocaleString() : ''}{a.deleted?.by ? ` by ${a.deleted.by}` : ''}</span>
          </span>
          <button className="btn sec sm" disabled={restore.isPending} onClick={() => restore.mutate(a.slug, { onError: (e) => toast(e.message) })}>Restore</button>
        </div>
      ))}
    </div>
  )
}

export default function Catalog() {
  const apis = useApis()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const status = params.get('status') ?? ''
  const team = params.get('team') ?? ''
  const trash = params.get('deleted') === '1'
  const patch = (k: string, v: string) => {
    const n = new URLSearchParams(params)
    if (v) n.set(k, v); else n.delete(k)
    setParams(n, { replace: true })
  }
  const input = useRef<HTMLInputElement>(null)
  useHotkey('/', () => input.current?.focus())

  const allTeams = useTeams()
  const bySlug = useMemo(() => new Map(allTeams.map((t) => [t.slug, t])), [allTeams])
  const label = (slug: string) => teamName(slug, bySlug.get(slug))
  const teams = useMemo(
    () => [...new Set(apis.map((a) => a.owner))].sort((x, y) => label(x).localeCompare(label(y))),
    [apis, bySlug],
  )

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return apis
      .filter((a) => (!status || a.status === status) && (!team || a.owner === team))
      .filter((a) => !needle || [a.slug, a.name, a.desc, ...a.tags, label(a.owner), a.owner, ...peopleOf(bySlug.get(a.owner))].join(' ').toLowerCase().includes(needle))
      .sort((x, y) => x.slug.localeCompare(y.slug))
  }, [apis, q, status, team, bySlug])

  return (
    <>
      <Crumb items={[{ label: 'Catalog' }]} />
      <nav className="tabs catalog-tabs" aria-label="Catalog sections">
        <NavLink to="/" end className={({ isActive }) => cx(isActive && 'on')}>APIs</NavLink>
        <NavLink to="/workflows" className={({ isActive }) => cx(isActive && 'on')}>Workflows</NavLink>
      </nav>
      <div className="cat-bar">
        <div className="cat-top">
          <label className="bigsearch">
            {Icon.search()}
            <input
              ref={input}
              placeholder="Search by name, description, team or person"
              value={q}
              onChange={(e) => patch('q', e.target.value)}
              autoComplete="off"
            />
            <span className="kbd">/</span>
          </label>
          <Link className="btn pri big" to="/new">{Icon.plus()} New Catalog</Link>
        </div>
        <div className="cat-filters">
          {!trash && (
            <>
              <div className="seg" role="group" aria-label="Filter by status">
                <button className={cx(!status && 'on')} aria-pressed={!status} onClick={() => patch('status', '')}>All</button>
                {(Object.keys(STATUS) as Status[]).map((s) => (
                  <button key={s} className={cx(status === s && 'on')} aria-pressed={status === s} onClick={() => patch('status', status === s ? '' : s)}>{STATUS[s].label}</button>
                ))}
              </div>
              <Picker
                className="cat-filter"
                label="Filter by team"
                value={team}
                onChange={(value) => patch('team', value)}
                options={[{ value: '', label: 'All teams' }, ...teams.map((t) => ({ value: t, label: label(t) }))]}
              />
            </>
          )}
          <button className="btn ghost sm cat-trash" onClick={() => setParams(trash ? {} : { deleted: '1' }, { replace: true })}>{trash ? '← Back to catalog' : 'Deleted'}</button>
        </div>
      </div>
      {trash ? <Trash /> : results.length ? (
        <div className="gal">{results.map((a) => <ApiCard key={a.slug} a={a} team={bySlug.get(a.owner)} />)}</div>
      ) : (
        <div className="card"><div className="empty">
          <h3>No APIs match your filters.</h3>
          <p className="muted">Try another status or team, or clear the search.</p>
          <div className="row">
            <button className="btn sec" onClick={() => setParams({}, { replace: true })}>Clear filters</button>
            <Link className="btn ghost" to="/endpoints">Search endpoints instead</Link>
          </div>
        </div></div>
      )}
    </>
  )
}
