import { useMemo, useRef } from 'react'
import { Link, NavLink, useSearchParams } from 'react-router-dom'
import { Icon, StatusChip, cx } from '../components/ui'
import { toast } from '../components/overlay'
import { useMyApis } from '../data/attention'
import { useApis, useDeletedApis, useDeps, useRestoreApi, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { updatedOn } from '../domain/format'
import { STATUS, shown } from '../domain/rules'
import type { Api, Status, Team } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { useHotkey } from '../lib/hooks'
import { Button, buttonClass } from '@martia_es/react'

/** The people behind an API are the members of its owner team, owners first. */
const peopleOf = (t?: Team) =>
  [...(t?.members ?? [])].sort((x, y) => Number(y.role === 'owner') - Number(x.role === 'owner')).map((m) => m.name)
const teamName = (slug: string, t?: Team) => t?.name ?? DEPT[slug] ?? slug

function ApiCard({ a, team, usedBy }: { a: Api; team?: Team; usedBy: number }) {
  const off = a.status === 'deprecated' || a.status === 'retired'
  return (
    <article className={cx('ccard', off && 'off')}>
      <div className="ccard__top">
        <h3><Link className="stretch" to={`/apis/${a.slug}`}>{a.name}</Link></h3>
        <StatusChip status={a.status} />
      </div>
      <p>{a.desc.replace(/[#*_`>]/g, '').split('\n').find((l) => l.trim()) ?? ''}</p>
      {a.tags.length > 0 && <div className="ccard__tags">{a.tags.slice(0, 3).map((t) => <span key={t} className="chip">{t}</span>)}</div>}
      <div className="ccard__foot">
        <span className="ell">{teamName(a.owner, team)} · <span className="mono">{shown(a).v}</span></span>
        <span>{usedBy ? `${usedBy} ${usedBy === 1 ? 'consumer' : 'consumers'}` : updatedOn(a)}</span>
      </div>
    </article>
  )
}

/** One group of checkboxes in the filter rail; values live in the URL as a comma-separated list. */
function Facet({ title, options, picked, onToggle }: { title: string; options: { value: string; label: string; n: number }[]; picked: string[]; onToggle: (v: string) => void }) {
  return (
    <fieldset className="facet">
      <legend>{title}</legend>
      {options.map((o) => (
        <label key={o.value} className="facet__opt">
          <input className="martia-check" type="checkbox" checked={picked.includes(o.value)} onChange={() => onToggle(o.value)} />
          <span className="grow ell">{o.label}</span><span className="faint small">{o.n}</span>
        </label>
      ))}
    </fieldset>
  )
}

function Trash() {
  const gone = useDeletedApis()
  const restore = useRestoreApi()
  if (!gone.length) return <div className="card martia-card martia-card--flush"><div className="empty martia-empty"><h3>Nothing deleted.</h3><p className="muted">Deleted APIs show up here and can be restored.</p></div></div>
  return (
    <div className="card martia-card martia-card--flush">
      {gone.map((a) => (
        <div key={a.slug} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
          <span className="stack" style={{ gap: 2, minWidth: 0 }}>
            <b className="ell">{a.name}</b>
            <span className="faint small ell"><span className="mono">{a.slug}</span> · deleted {a.deleted ? new Date(a.deleted.at).toLocaleString() : ''}{a.deleted?.by ? ` by ${a.deleted.by}` : ''}</span>
          </span>
          <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => restore.mutate(a.slug, { onError: (e) => toast(e.message) })}>Restore</Button>
        </div>
      ))}
    </div>
  )
}

export default function Catalog() {
  const apis = useApis()
  const deps = useDeps()
  const gone = useDeletedApis()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const list = (k: string) => (params.get(k) ?? '').split(',').filter(Boolean)
  const statuses = list('status')
  const picked = list('team')
  const auths = list('auth')
  const trash = params.get('deleted') === '1'
  const onlyMine = params.get('mine') === '1'
  const mineSlugs = new Set(useMyApis().owned.map((a) => a.slug))
  const patch = (k: string, v: string) => {
    const n = new URLSearchParams(params)
    if (v) n.set(k, v); else n.delete(k)
    setParams(n, { replace: true })
  }
  const toggle = (k: string, cur: string[], v: string) => patch(k, (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).join(','))
  const input = useRef<HTMLInputElement>(null)
  useHotkey('/', () => input.current?.focus())

  const allTeams = useTeams()
  const bySlug = useMemo(() => new Map(allTeams.map((t) => [t.slug, t])), [allTeams])
  const label = (slug: string) => teamName(slug, bySlug.get(slug))
  const usedBy = useMemo(() => deps.reduce<Record<string, number>>((m, d) => ({ ...m, [d.target]: (m[d.target] ?? 0) + 1 }), {}), [deps])

  const needle = q.trim().toLowerCase()
  const matches = (a: Api) => !needle || [a.slug, a.name, a.desc, ...a.tags, label(a.owner), a.owner, ...peopleOf(bySlug.get(a.owner))].join(' ').toLowerCase().includes(needle)
  const searched = useMemo(() => apis.filter(matches), [apis, q, bySlug])
  const results = searched
    .filter((a) => (!onlyMine || mineSlugs.has(a.slug)) && (!statuses.length || statuses.includes(a.status)) && (!picked.length || picked.includes(a.owner)) && (!auths.length || auths.some((x) => (x === 'none' ? a.auth.length === 0 : a.auth.includes(x)))))
    .sort((x, y) => (usedBy[y.slug] ?? 0) - (usedBy[x.slug] ?? 0) || x.name.localeCompare(y.name))
  const count = (f: (a: Api) => boolean) => searched.filter(f).length
  const teams = [...new Set(apis.map((a) => a.owner))].sort((x, y) => label(x).localeCompare(label(y)))
  const schemes = [...new Set(apis.flatMap((a) => a.auth))].sort()
  const anyFilter = Number(onlyMine) + statuses.length + picked.length + auths.length > 0

  return (
    <>
      <Crumb items={[{ label: 'Catalog' }]} />
      <div className="cat">
        <div className="cat__head">
          <div><h1>Catalog</h1><p className="muted">Everything the organisation publishes, in one place.</p></div>
          <Link className={buttonClass({ variant: 'primary' })} to="/new">{Icon.plus()} New API</Link>
        </div>
        <nav className="tabs catalog-tabs martia-tabs martia-tabs--underline" aria-label="Catalog sections">
          <NavLink to="/catalog" end className={({ isActive }) => cx('martia-tab', isActive && !trash && 'on')}>APIs<em>{apis.length}</em></NavLink>
          <NavLink to="/endpoints" className={({ isActive }) => cx('martia-tab', isActive && 'on')}>Operations<em>{apis.reduce((n, a) => n + a.ops.length, 0)}</em></NavLink>
          <NavLink to="/workflows" className={({ isActive }) => cx('martia-tab', isActive && 'on')}>Workflows</NavLink>
        </nav>
        <label className="bigsearch">
          {Icon.search()}
          <input ref={input} placeholder="Search by name, description, team or person" value={q} onChange={(e) => patch('q', e.target.value)} autoComplete="off" />
          <span className="kbd">/</span>
        </label>
        <div className="cat__body">
          <aside className="cat__rail" aria-label="Filters">
            <Facet title="Status" picked={statuses} onToggle={(v) => toggle('status', statuses, v)}
              options={(Object.keys(STATUS) as Status[]).map((s) => ({ value: s, label: STATUS[s].label, n: count((a) => a.status === s) }))} />
            <Facet title="Team" picked={picked} onToggle={(v) => toggle('team', picked, v)}
              options={teams.map((t) => ({ value: t, label: label(t), n: count((a) => a.owner === t) }))} />
            {schemes.length > 0 && <Facet title="Authentication" picked={auths} onToggle={(v) => toggle('auth', auths, v)}
              options={[...schemes.map((x) => ({ value: x, label: x, n: count((a) => a.auth.includes(x)) })), { value: 'none', label: 'None', n: count((a) => a.auth.length === 0) }]} />}
            <Button variant="ghost" size="sm" className="cat-trash" onClick={() => setParams(trash ? {} : { deleted: '1' }, { replace: true })}>{trash ? '← Back to the catalog' : `Deleted APIs (${gone.length})`}</Button>
          </aside>
          <section className="cat__results">
            {trash ? <Trash /> : (
              <>
                <div className="cat__summary">
                  <span className="row">
                    <span className="muted">{results.length} {results.length === 1 ? 'API' : 'APIs'}</span>
                    <span className="seg martia-seg seg--soft martia-seg martia-seg--sm" role="group" aria-label="Scope">
                      <button className={cx('martia-seg__item', !onlyMine && 'on')} aria-pressed={!onlyMine} onClick={() => patch('mine', '')}>All</button>
                      <button className={cx('martia-seg__item', onlyMine && 'on')} aria-pressed={onlyMine} onClick={() => patch('mine', '1')}>My teams</button>
                    </span>
                  </span>
                  {anyFilter && <Button variant="ghost" size="sm" onClick={() => setParams(q ? { q } : {}, { replace: true })}>Clear filters</Button>}
                </div>
                {results.length ? (
                  <div className="cgrid">{results.map((a) => <ApiCard key={a.slug} a={a} team={bySlug.get(a.owner)} usedBy={usedBy[a.slug] ?? 0} />)}</div>
                ) : (
                  <div className="card martia-card martia-card--flush"><div className="empty martia-empty">
                    <h3>No APIs match your filters.</h3>
                    <p className="muted">Try another status or team, or clear the search.</p>
                    <div className="row">
                      <Button variant="outline" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>
                      <Link className={buttonClass({ variant: 'ghost' })} to={`/endpoints${q ? `?q=${encodeURIComponent(q)}` : ''}`}>Search operations instead</Link>
                    </div>
                  </div></div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </>
  )
}
