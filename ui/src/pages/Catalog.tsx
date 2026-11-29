import { useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Icon, StatusChip, cx } from '../components/ui'
import { toast } from '../components/overlay'
import { useApis, useDeletedApis, useRestoreApi } from '../data/queries'
import { DEPT, PEOPLE } from '../data/seed'
import { hash, initials, updatedOn } from '../domain/format'
import type { Api } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { useHotkey } from '../lib/hooks'

function ApiCard({ a }: { a: Api }) {
  const off = a.status === 'deprecated' || a.status === 'retired'
  const ppl = PEOPLE[a.slug] ?? []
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
          <span className="faint small ell">{DEPT[a.owner] ?? a.owner} department</span>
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
  const trash = params.get('deleted') === '1'
  const input = useRef<HTMLInputElement>(null)
  useHotkey('/', () => input.current?.focus())

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return apis
      .filter((a) => !needle || [a.slug, a.name, a.desc, ...a.tags, DEPT[a.owner] ?? '', a.owner, ...(PEOPLE[a.slug] ?? [])].join(' ').toLowerCase().includes(needle))
      .sort((x, y) => x.slug.localeCompare(y.slug))
  }, [apis, q])

  return (
    <>
      <Crumb items={[{ label: 'Catalog' }]} />
      <div className="row wrap cat-bar" style={{ gap: 12 }}>
        <label className="bigsearch">
          {Icon.search()}
          <input
            ref={input}
            placeholder="Search by name, description, team or person"
            value={q}
            onChange={(e) => setParams(e.target.value ? { q: e.target.value } : {}, { replace: true })}
            autoComplete="off"
          />
          <span className="kbd">/</span>
        </label>
        <button className={cx('btn', trash ? 'pri' : 'ghost')} onClick={() => setParams(trash ? {} : { deleted: '1' }, { replace: true })}>{trash ? 'Back to catalog' : 'Deleted'}</button>
        <Link className="btn pri" to="/new">New API</Link>
      </div>
      {trash ? <Trash /> : results.length ? (
        <div className="gal">{results.map((a) => <ApiCard key={a.slug} a={a} />)}</div>
      ) : (
        <div className="card"><div className="empty">
          <h3>No APIs match your search.</h3>
          <p className="muted">Search looks at the name, description, team and people.</p>
          <div className="row">
            <button className="btn sec" onClick={() => setParams({}, { replace: true })}>Clear search</button>
            <Link className="btn ghost" to="/endpoints">Search endpoints instead</Link>
          </div>
        </div></div>
      )}
    </>
  )
}
