import { Link, useOutletContext } from 'react-router-dom'
import { Method, cx } from '../../components/ui'
import { canEvolve, useDeployments, useDeps, useEnvs, useAllBindings, useApis, useTeams } from '../../data/queries'
import { Markdown } from '../../lib/Markdown'
import { DEPT } from '../../data/seed'
import { ENV_POLICY } from '../../domain/envs'
import { initials } from '../../domain/format'
import { score, shown } from '../../domain/rules'
import type { Api } from '../../domain/types'
import { buttonClass } from '@martia_es/react'

/** Which version runs in each environment (or, without deployment records, whether it is connected). */
function Environments({ a }: { a: Api }) {
  const envs = useEnvs()
  const bindings = useAllBindings()[a.slug] ?? []
  const deployments = useDeployments(a.slug).data ?? []
  const tracked = canEvolve()
  const base = `/apis/${a.slug}`
  return (
    <section className="card martia-card martia-card--flush">
      <div className="h">Where it runs<span className="sp" /><Link className="link" to={tracked ? `${base}/versions` : `${base}/environments`}>{tracked ? 'Deployment history' : 'Connect environments'}</Link></div>
      {envs.length === 0 ? <div className="pad muted top-line">No environments are set up yet.</div> : (
        <div className="env-strip">
          {envs.map((e) => {
            const dep = deployments.find((d) => d.env === e.name)
            const bound = bindings.some((b) => b.name === e.name)
            return (
              <div key={e.name} className="env-strip__cell">
                <span className="muted">{e.name}</span>
                <span className={cx('env-strip__v', dep && 'mono', !(dep || bound) && 'faint')}>{tracked ? dep?.version ?? 'Not deployed' : bound ? 'Connected' : 'Not set up'}</span>
                {dep && <span className="small faint">{dep.by} · {new Date(dep.at).toLocaleDateString()}</span>}
                <span className={cx('small b', `pol-${e.policy}`)}>{ENV_POLICY[e.policy].label}</span>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default function Overview() {
  const a = useOutletContext<Api>()
  const teams = useTeams()
  const deps = useDeps()
  const apis = useApis()
  const v = shown(a)
  const base = `/apis/${a.slug}`
  const team = teams.find((item) => item.slug === a.owner)
  const people = [...(team?.members ?? [])].sort((x, y) => Number(y.role === 'owner') - Number(x.role === 'owner'))
  const ev = v.testEvidence
  const usedBy = deps.filter((d) => d.target === a.slug)
  const dependsOn = deps.filter((d) => d.api === a.slug)
  const nameOf = (slug: string) => apis.find((x) => x.slug === slug)?.name ?? slug
  const published = a.versions.filter((x) => x.status !== 'draft').length

  const trust = [
    { label: 'Owner tests', value: ev ? `${ev.owner_tests_passed}/${ev.owner_tests_total}` : '—', note: ev?.commit ? `${v.v} · commit ${ev.commit.slice(0, 7)}` : 'No CI evidence for this version', bad: !!ev && ev.owner_tests_passed < ev.owner_tests_total },
    { label: 'Consumer tests', value: ev ? `${ev.consumer_tests_passed}/${ev.consumer_tests_total}` : '—', note: ev ? (ev.consumer_tests_passed < ev.consumer_tests_total ? `${ev.consumer_tests_total - ev.consumer_tests_passed} failing` : 'All passing') : 'Written by the teams that use it', bad: !!ev && ev.consumer_tests_passed < ev.consumer_tests_total },
    { label: 'Design quality', value: `${score(v)}/100`, note: v.fin.length ? `${v.fin.length} ${v.fin.length === 1 ? 'finding' : 'findings'}` : 'No findings', bad: score(v) < 75 },
    { label: 'Versions', value: String(published), note: `Latest ${v.v} · ${v.age}`, bad: false },
  ]

  return (
    <div className="ov">
      <div className="ov__main">
        {a.desc && <div className="lead"><Markdown text={a.desc} /></div>}
        <Environments a={a} />

        <section className="card martia-card martia-card--flush">
          <div className="h">Can I rely on it?<span className="sp" />{ev?.run_url && <a className="link" href={ev.run_url} target="_blank" rel="noreferrer">Open CI run</a>}</div>
          <div className="trust">
            {trust.map((t) => (
              <div key={t.label} className="trust__tile">
                <span className="small muted">{t.label}</span>
                <span className={cx('trust__value', t.bad && 'bad-text')}>{t.value}</span>
                <span className="small faint">{t.note}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card martia-card martia-card--flush">
          <div className="h">Operations<span className="chip">{a.ops.length}</span><span className="sp" /><Link className="link" to={`${base}/try`}>All endpoints</Link></div>
          {a.ops.slice(0, 5).map((o, i) => (
            <Link key={o.method + o.path} className="op-row" to={`${base}/try?sel=${a.slug}:${i}`}>
              <Method m={o.method} />
              <span className="b grow ell">{o.summary || o.path}</span>
              <span className="mono faint ell">{o.path}</span>
            </Link>
          ))}
          {a.ops.length === 0 && <div className="pad muted top-line">The contract has no operations yet.</div>}
        </section>
      </div>

      <aside className="ov__side">
        <section className="card martia-card martia-card--flush">
          <div className="h">Contact</div>
          <div className="side-list">
            {people.length === 0 && <span className="muted">{team?.name ?? DEPT[a.owner] ?? a.owner} has no members listed.</span>}
            {people.slice(0, 4).map((m) => (
              <div key={m.name} className="person">
                <span className="person__av">{initials(m.name)}</span>
                <div><div className="b">{m.name}</div><div className="small faint">{m.role === 'owner' ? 'Owner' : 'Member'} · {team?.name ?? a.owner}</div></div>
              </div>
            ))}
            <div className="row" style={{ gap: 8 }}>
              <Link className={buttonClass({ variant: 'outline', size: 'sm', className: 'grow' })} to={`/inbox?api=${a.slug}`}>Private message</Link>
              <Link className={buttonClass({ variant: 'outline', size: 'sm', className: 'grow' })} to={`${base}/discussions`}>Ask publicly</Link>
            </div>
          </div>
        </section>

        <section className="card martia-card martia-card--flush">
          <div className="h">Details</div>
          <dl className="kv">
            <dt>Team</dt><dd><Link to={`/teams/${a.owner}`}>{team?.name ?? DEPT[a.owner] ?? a.owner}</Link></dd>
            <dt>Authentication</dt><dd>{a.auth.length ? a.auth.join(', ') : 'None'}</dd>
            {a.tags.length > 0 && <><dt>Tags</dt><dd>{a.tags.join(', ')}</dd></>}
            {a.repoUrl && <><dt>Repository</dt><dd><a href={a.repoUrl} target="_blank" rel="noreferrer">Open</a></dd></>}
            <dt>Contract</dt><dd className="mono">{v.v}</dd>
          </dl>
        </section>

        <section className="card martia-card martia-card--flush">
          <div className="h">Relations<span className="sp" /><Link className="link" to={`${base}/dependencies`}>Manage</Link></div>
          <dl className="kv">
            <dt>Used by</dt><dd>{usedBy.length ? usedBy.map((d) => <Link key={d.api} to={`/apis/${d.api}`}>{nameOf(d.api)}</Link>).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ', ', el] : [el]), []) : <span className="faint">Nobody yet</span>}</dd>
            <dt>Depends on</dt><dd>{dependsOn.length ? dependsOn.map((d) => <Link key={d.target} to={`/apis/${d.target}`}>{nameOf(d.target)}</Link>).reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ', ', el] : [el]), []) : <span className="faint">Nothing declared</span>}</dd>
          </dl>
        </section>
      </aside>
    </div>
  )
}
