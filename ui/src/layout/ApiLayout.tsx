import { Link, NavLink, Outlet, useLocation, useMatches, useParams } from 'react-router-dom'
import { Banner, StatusChip, TagChip, Chip, cx } from '../components/ui'
import { openModal } from '../components/overlay'
import { StatusDialog } from '../components/StatusDialog'
import { useAllBindings, useApi, useDeps, useEnvs } from '../data/queries'
import { NEXT, NEXT_VERB, latestPub, shown } from '../domain/rules'
import type { Api } from '../domain/types'
import { Crumb } from './AppShell'

function Notice({ a }: { a: Api }) {
  if (a.status === 'deprecated')
    return <Banner kind="warn"><b>This API is deprecated.</b> Existing integrations keep working, but new ones should use its replacement. See the description.</Banner>
  if (a.status === 'retired')
    return <Banner kind="bad"><b>This API is retired.</b> It is kept for reference. The test console is not available.</Banner>
  if (a.status === 'draft')
    return <Banner kind="info"><b>This API is a draft.</b> Its endpoints don’t appear in endpoint search. Publish it so other teams can find and read it.</Banner>
  return null
}

export function NotFound({ what }: { what: string }) {
  return (
    <div className="card"><div className="empty"><h3>No {what} found.</h3><Link className="btn pri" to="/">Back to the catalog</Link></div></div>
  )
}

/**
 * One layout for every page of an API: the same header and tabs, only the content below changes.
 * The Try API tab is "raw" (full width, owns its scrolling); the rest sit in a padded, scrolling body.
 */
export default function ApiLayout() {
  const { slug } = useParams()
  const a = useApi(slug)
  const envs = useEnvs()
  const bindings = useAllBindings()
  const deps = useDeps()
  const { pathname } = useLocation()
  const handle = useMatches().at(-1)?.handle as { label?: string; raw?: boolean } | undefined

  if (!a) return <div className="page"><NotFound what="API" /></div>

  const pub = latestPub(a)
  const nx = NEXT[a.status]
  const base = `/apis/${a.slug}`
  const tabs: [string, string, string | number, boolean?][] = [
    [base, 'Overview', '', true],
    [`${base}/docs`, 'Docs', ''],
    [`${base}/try`, 'Try API', a.ops.length],
    [`${base}/versions`, 'Versions', a.versions.length],
    [`${base}/consumer-tests`, 'Consumer tests', ''],
    [`${base}/dependencies`, 'Dependencies', deps.filter((d) => d.api === a.slug).length],
    [`${base}/environments`, 'Environments', `${(bindings[a.slug] ?? []).length}/${envs.length}`],
  ]
  const isOn = (to: string, end?: boolean) =>
    end ? pathname === to : pathname === to || pathname.startsWith(to + '/') || (to.endsWith('/versions') && (pathname.endsWith('/compare') || pathname.includes('/drafts/')))

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { to: base, label: a.name }, ...(handle?.label ? [{ label: handle.label }] : [])]} />
      <div className="apihead">
        <div className="ah-top">
          <h1>{a.name}</h1>
          <StatusChip status={a.status} />
          <Chip cls="c-grey" mono>{(pub ?? shown(a)).v}</Chip>
          {a.tags.slice(0, 3).map((t) => <TagChip key={t} tag={t} />)}
          <span className="sp" />
          {nx && <button className="btn pri sm" onClick={() => openModal(<StatusDialog api={a} />)}>{NEXT_VERB[nx]}{a.status === 'draft' ? '' : ' API'}…</button>}
          <Link className="btn sec sm" to={`${base}/settings`}>Edit details</Link>
        </div>
        <nav className="tabs" aria-label="API sections">
          {tabs.map(([to, label, n, end]) => (
            <NavLink key={to} to={to} end={end} className={cx(isOn(to, end) && 'on')}>
              {label}{n !== '' && <em>{n}</em>}
            </NavLink>
          ))}
          <NavLink to="/workflows" className={({ isActive }) => cx(isActive && 'on')}>Workflows</NavLink>
        </nav>
      </div>
      {handle?.raw ? (
        <Outlet context={a} />
      ) : (
        <div className="apibody"><div className="pg"><Notice a={a} /><Outlet context={a} /></div></div>
      )}
    </>
  )
}
