import { Link, NavLink, Outlet, useLocation, useMatches, useParams, useSearchParams } from 'react-router-dom'
import { Banner, StatusChip, TagChip, Chip, cx } from '../components/ui'
import { openModal } from '../components/overlay'
import { StatusDialog } from '../components/StatusDialog'
import { useAllBindings, useApi, useDeps, useEnvs, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { NEXT, NEXT_VERB, latestPub, shown } from '../domain/rules'
import type { Api } from '../domain/types'
import { EditContractButton } from '../features/evolution/EvolutionPanels'
import { Crumb } from './AppShell'
import { Button, buttonClass } from '@martia_es/react'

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
    <div className="card martia-card martia-card--flush"><div className="empty martia-empty"><h3>No {what} found.</h3><Link className={buttonClass({ variant: 'primary' })} to="/catalog">Back to the catalog</Link></div></div>
  )
}

/**
 * One layout for every page of an API: the same header and tabs, only the content below changes.
 * The Endpoints tab is "raw" (full width, owns its scrolling); the rest sit in a padded, scrolling body.
 */
export default function ApiLayout() {
  const { slug } = useParams()
  const a = useApi(slug)
  const envs = useEnvs()
  const bindings = useAllBindings()
  const deps = useDeps()
  const teams = useTeams()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const handle = useMatches().at(-1)?.handle as { label?: string; raw?: boolean } | undefined

  if (!a) return <div className="page"><NotFound what="API" /></div>

  const pub = latestPub(a)
  const nx = NEXT[a.status]
  const base = `/apis/${a.slug}`
  const selected = pathname === `${base}/versions` ? a.versions.find((v) => v.v === params.get('v')) : undefined
  const editable = a.status === 'retired' ? undefined : selected ?? shown(a)
  const editing = pathname.endsWith('/edit') || pathname.startsWith(`${base}/drafts/`)
  const team = teams.find((t) => t.slug === a.owner)?.name ?? DEPT[a.owner] ?? a.owner
  const usedBy = deps.filter((d) => d.target === a.slug).length
  // Five sections, each answering one question; related pages sit under the same tab.
  const sections: { to: string; label: string; end?: boolean; pages: [string, string, (string | number)?][] }[] = [
    { to: base, label: 'Overview', end: true, pages: [] },
    { to: `${base}/try`, label: 'Endpoints', pages: [[`${base}/try`, 'Endpoints']] },
    { to: `${base}/versions`, label: 'Versions', pages: [[`${base}/versions`, 'History', a.versions.length], [`${base}/compare`, 'Compare']] },
    { to: `${base}/discussions`, label: 'Community', pages: [[`${base}/discussions`, 'Discussions'], [`${base}/dependencies`, 'Dependencies', usedBy || ''], [`${base}/consumer-tests`, 'Consumer tests']] },
    { to: `${base}/settings`, label: 'Settings', pages: [[`${base}/settings`, 'Details'], [`${base}/environments`, 'Environments', `${(bindings[a.slug] ?? []).length}/${envs.length}`]] },
  ]
  const within = (to: string) => pathname === to || pathname.startsWith(to + '/')
  const isOn = (s: (typeof sections)[number]) =>
    s.end ? pathname === s.to : s.pages.some(([to]) => within(to))
  const current = sections.find(isOn)

  return (
    <>
      <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { to: base, label: a.name }, ...(handle?.label ? [{ label: handle.label }] : [])]} />
      {/* Editing gets the whole page: the breadcrumb is enough to know where you are and to leave. */}
      {!editing && (
        <>
        <div className="apihead">
          <div className="ah-top">
            <span className="ah-mark" aria-hidden="true">{a.name.slice(0, 1).toUpperCase()}</span>
            <div className="ah-title">
              <div className="row wrap" style={{ gap: 10 }}>
                <h1>{a.name}</h1>
                <StatusChip status={a.status} />
                <Chip cls="c-grey" mono>{(pub ?? shown(a)).v}</Chip>
                {a.tags.slice(0, 3).map((t) => <TagChip key={t} tag={t} />)}
              </div>
              <span className="muted small">Owned by {team}{usedBy ? ` · used by ${usedBy} ${usedBy === 1 ? 'API' : 'APIs'}` : ''}</span>
            </div>
            <span className="sp" />
            {editable && <EditContractButton api={a} version={editable} />}
            {nx && <Button variant="outline" size="sm" onClick={() => openModal(<StatusDialog api={a} />, { standalone: true })}>{NEXT_VERB[nx]}{a.status === 'draft' ? '' : ' API'}…</Button>}
            {a.status !== 'retired' && !within(`${base}/try`) && <Link className={buttonClass({ variant: 'primary', size: 'sm' })} to={`${base}/try`}>Try API</Link>}
          </div>
          <nav className="tabs martia-tabs martia-tabs--underline" aria-label="API sections">
            {sections.map((s) => (
              <NavLink key={s.label} to={s.to} end={s.end} className={cx('martia-tab', isOn(s) && 'on')}>{s.label}</NavLink>
            ))}
          </nav>
        </div>
        {current && current.pages.length > 1 && (
          <nav className="subnav" aria-label={`${current.label} pages`}>
            {current.pages.map(([to, label, n]) => (
              <NavLink key={to} to={to} className={cx(within(to) && 'on')}>{label}{n !== undefined && n !== '' && <em>{n}</em>}</NavLink>
            ))}
          </nav>
        )}
        </>
      )}
      {handle?.raw ? (
        <Outlet context={a} />
      ) : (
        <div className={cx('apibody', editing && 'editing')}><div className="pg">{!editing && <Notice a={a} />}<Outlet context={a} /></div></div>
      )}
    </>
  )
}
