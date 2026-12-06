import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCurrentUser } from '../auth/useCurrentUser'
import { StatusChip, cx } from '../components/ui'
import { useApis, useDeployments, useDeps, useNotifications, useTeams } from '../data/queries'
import { DEPT } from '../data/seed'
import { score, shown } from '../domain/rules'
import type { Api } from '../domain/types'
import { ageDays } from '../domain/format'
import { Crumb } from '../layout/AppShell'

type Role = 'all' | 'owner' | 'consumer'
interface Task { key: string; role: Exclude<Role, 'all'>; kind: string; tone: 'info' | 'bad' | 'warn' | 'ok'; title: string; meta: string; cta: string; to: string }

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 20 ? 'Good afternoon' : 'Good evening'
}

/** One of your APIs: lifecycle, the version in each environment and how well it is designed. */
function OwnedCard({ a }: { a: Api }) {
  const v = shown(a)
  const deployments = useDeployments(a.slug).data ?? []
  return (
    <Link className="hcard" to={`/apis/${a.slug}`}>
      <div className="hcard__top"><b>{a.name}</b><StatusChip status={a.status} /></div>
      <div className="hcard__envs">
        {deployments.length
          ? deployments.map((d) => <span key={d.env} className="chip mono">{d.env} {d.version}</span>)
          : <span className="chip mono">{v.v}</span>}
      </div>
      <div className="hcard__foot"><span>{a.ops.length} operations</span><span>Design {score(v)}/100</span></div>
    </Link>
  )
}

export default function Home() {
  const me = useCurrentUser()
  const apis = useApis()
  const teams = useTeams()
  const deps = useDeps()
  const inbox = useNotifications().data
  const [role, setRole] = useState<Role>('all')

  const mine = teams.filter((t) => t.members.some((m) => (me.subject ? m.subject === me.subject : m.name === me.name)))
  const mySlugs = new Set(mine.map((t) => t.slug))
  const owned = apis.filter((a) => mySlugs.has(a.owner))
  const ownedSlugs = new Set(owned.map((a) => a.slug))
  const find = (slug: string) => apis.find((a) => a.slug === slug)
  const used = useMemo(() => {
    const targets = new Map<string, Api>()
    deps.filter((d) => ownedSlugs.has(d.api)).forEach((d) => { const t = find(d.target); if (t && !ownedSlugs.has(t.slug)) targets.set(t.slug, t) })
    return [...targets.values()]
  }, [deps, apis, teams])

  const tasks: Task[] = [
    ...(inbox?.items ?? []).filter((n) => !n.readAt).map((n): Task => ({
      key: n.id,
      role: ownedSlugs.has(n.apiSlug) ? 'owner' : 'consumer',
      kind: n.kind === 'consumer_test' ? 'Test review' : 'Question',
      tone: n.kind === 'consumer_test' ? 'info' : 'ok',
      title: n.title,
      meta: `${find(n.apiSlug)?.name ?? n.apiSlug} · ${n.actor}`,
      cta: n.kind === 'consumer_test' ? 'Review' : 'Reply',
      to: n.kind === 'consumer_test' ? `/apis/${n.apiSlug}/consumer-tests?filter=pending` : n.audience === 'team' ? `/inbox?thread_id=${n.threadId}` : `/apis/${n.apiSlug}/discussions?thread_id=${n.threadId}`,
    })),
    ...used.filter((t) => t.status === 'deprecated' || t.status === 'retired').map((t): Task => {
      const plan = t.versions.find((v) => v.sunset || v.successor)
      return {
        key: `mig-${t.slug}`, role: 'consumer', kind: 'Migration', tone: 'warn',
        title: `${t.name} is ${t.status}`,
        meta: [plan?.sunset && `Stops working ${plan.sunset}`, plan?.successor && `move to ${plan.successor}`].filter(Boolean).join(' · ') || 'Ask the owning team for a replacement',
        cta: 'Plan', to: '/migrations',
      }
    }),
    ...owned.filter((a) => a.status === 'draft').map((a): Task => ({
      key: `draft-${a.slug}`, role: 'owner', kind: 'Draft', tone: 'info',
      title: `${a.name} is not published yet`, meta: 'Other teams can’t find its operations until you publish it',
      cta: 'Open', to: `/apis/${a.slug}/versions`,
    })),
  ]
  const visible = tasks.filter((t) => role === 'all' || t.role === role)
  const recent = [...apis].filter((a) => a.status !== 'retired').sort((x, y) => ageDays(x) - ageDays(y)).slice(0, 5)

  return (
    <>
      <Crumb items={[{ label: 'Home' }]} />
      <div className="home">
        <div className="home__head">
          <div>
            <h1>{greeting()}, {me.name.split(' ')[0]}</h1>
            <p className="muted">{visible.length ? `${visible.length} ${visible.length === 1 ? 'thing needs' : 'things need'} your attention.` : 'Nothing needs your attention right now.'}</p>
          </div>
          <div className="row">
            <Link className="btn sec" to="/new?mode=import">Import OpenAPI</Link>
            <Link className="btn pri" to="/new">New API</Link>
          </div>
        </div>

        <div className="home__grid">
          <section className="card" aria-label="Needs your attention">
            <div className="h">
              Needs your attention<span className="sp" />
              <div className="seg seg--soft" role="group" aria-label="Show tasks as">
                {(['all', 'owner', 'consumer'] as Role[]).map((r) => (
                  <button key={r} className={cx(role === r && 'on')} aria-pressed={role === r} onClick={() => setRole(r)}>{r === 'all' ? 'All' : r === 'owner' ? 'As owner' : 'As consumer'}</button>
                ))}
              </div>
            </div>
            {visible.length === 0 && <div className="pad muted" style={{ borderTop: '1px solid var(--line)' }}>You’re all caught up.</div>}
            {visible.map((t) => (
              <div key={t.key} className="task">
                <span className={cx('task__kind', `tone-${t.tone}`)}>{t.kind}</span>
                <div className="grow"><div className="b ell">{t.title}</div><div className="small muted ell">{t.meta}</div></div>
                <Link className="btn sec sm" to={t.to}>{t.cta}</Link>
              </div>
            ))}
          </section>

          <section className="card" aria-label="Recently updated">
            <div className="h">Recently updated</div>
            <div className="activity">
              {recent.map((a) => (
                <Link key={a.slug} to={`/apis/${a.slug}/versions`} className="activity__item">
                  <span className="activity__dot" />
                  <span><b>{a.name}</b> <span className="mono">{shown(a).v}</span><span className="small muted"> · {a.versions[0].age}</span></span>
                </Link>
              ))}
            </div>
          </section>
        </div>

        <section className="home__section">
          <div className="home__sh"><h2>APIs you publish</h2><Link to="/catalog">Open catalog</Link></div>
          {owned.length ? (
            <div className="hgrid">{owned.map((a) => <OwnedCard key={a.slug} a={a} />)}</div>
          ) : (
            <div className="card"><div className="pad muted">{mine.length ? 'Your teams don’t own any API yet.' : 'You are not on any team yet. Ask an admin to add you, or browse the catalog.'}</div></div>
          )}
        </section>

        <section className="home__section">
          <div className="home__sh"><h2>APIs you use</h2><Link to="/migrations">Manage dependencies</Link></div>
          {used.length ? (
            <div className="hgrid">
              {used.map((t) => {
                const off = t.status === 'deprecated' || t.status === 'retired'
                return (
                  <Link key={t.slug} className={cx('hcard', off && 'hcard--warn')} to={`/apis/${t.slug}`}>
                    <div className="hcard__top"><b>{t.name}</b><span className="small muted">{teams.find((x) => x.slug === t.owner)?.name ?? DEPT[t.owner] ?? t.owner}</span></div>
                    <span className={cx('small', off ? 'warn-text' : 'ok-text')}>{off ? `${t.status === 'retired' ? 'Retired' : 'Deprecated'} · plan your migration` : `${shown(t).v} · up to date`}</span>
                  </Link>
                )
              })}
            </div>
          ) : (
            <div className="card"><div className="pad muted">Your APIs don’t declare any dependency yet. Declare them from an API’s Community tab to get warned before they change.</div></div>
          )}
        </section>
      </div>
    </>
  )
}
