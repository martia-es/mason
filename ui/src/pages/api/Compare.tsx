import { useMemo } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { Banner, Card, Chip, Empty, Method, Select } from '../../components/ui'
import { repo } from '../../data/repository'
import { useVersionDiff } from '../../data/queries'
import { ContractDiff } from '../../features/evolution/ContractDiff'
import type { Api, ChangeSeverity, ContractChange } from '../../domain/types'
import { buttonClass } from '@martia_es/react'

const SEV: Record<ChangeSeverity, { label: string; cls: string }> = {
  breaking: { label: 'Breaking', cls: 'bad' },
  warning: { label: 'Review', cls: 'tone-warn' },
  non_breaking: { label: 'Compatible', cls: 'tone-ok' },
}
const RANK: Record<ChangeSeverity, number> = { breaking: 0, warning: 1, non_breaking: 2 }

/** "GET /pets/{id} > response 200 > owner > name" → endpoint + where inside it ("response 200 › owner › name"). */
function split(location: string) {
  const [op, ...rest] = location.split(' > ')
  const [method, ...path] = op.split(' ')
  return { method, path: path.join(' '), where: rest.join(' › ') }
}

type Group = { key: string; method: string; path: string; worst: ChangeSeverity; items: (ContractChange & { where: string })[] }

/** Changes grouped by endpoint, the endpoints with the worst changes first. */
function byEndpoint(changes: ContractChange[]): Group[] {
  const groups = new Map<string, Group>()
  for (const c of changes) {
    const { method, path, where } = split(c.location)
    const key = `${method} ${path}`
    const g = groups.get(key) ?? { key, method, path, worst: c.severity, items: [] }
    if (RANK[c.severity] < RANK[g.worst]) g.worst = c.severity
    g.items.push({ ...c, where })
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => RANK[a.worst] - RANK[b.worst] || a.path.localeCompare(b.path) || a.method.localeCompare(b.method))
}

function PublishCheck({ a, breaking, warnings, total }: { a: Api; breaking: number; warnings: number; total: number }) {
  return (
    <Card title="Publish check">
      <div className="b stack" style={{ gap: 12 }}>
        {breaking > 0 ? <Banner kind="bad"><b>Major version required.</b> {breaking} breaking change{breaking > 1 ? 's' : ''}: existing clients will fail against the new contract.</Banner>
          : warnings > 0 ? <Banner kind="warn"><b>Needs a decision.</b> {warnings} change{warnings > 1 ? 's' : ''} may affect clients. Review them before publishing.</Banner>
            : total > 0 ? <Banner><b>Backward compatible.</b> A minor version is enough.</Banner>
              : <Banner><b>No visible changes.</b> At most a patch version.</Banner>}
        <Link className={buttonClass({ variant: 'outline' })} to={`/apis/${a.slug}/versions`}>Review lifecycle →</Link>
      </div>
    </Card>
  )
}

export default function Compare() {
  const a = useOutletContext<Api>()
  const [params, setParams] = useSearchParams()
  const versions = a.versions.map((v) => v.v)
  const from = params.get('from') ?? versions[1] ?? versions[0]
  const to = params.get('to') ?? versions[0]
  const diff = useVersionDiff(a.slug, from, to)
  const groups = useMemo(() => byEndpoint(diff.data?.changes ?? []), [diff.data])
  const total = diff.data?.changes.length ?? 0
  const compatible = total - (diff.data?.breaking ?? 0) - (diff.data?.warnings ?? 0)

  const set = (k: 'from' | 'to', v: string) => setParams({ from, to, [k]: v }, { replace: true })
  const select = (k: 'from' | 'to', value: string) => (
    <Select className="input mono" aria-label={k === 'from' ? 'From version' : 'To version'} value={value} onChange={(e) => set(k, e.target.value)}>{versions.map((v) => <option key={v}>{v}</option>)}</Select>
  )

  const body = !repo().versionDiff ? <Empty>The semantic diff needs the catalog service. Run “make dev” instead of the mock.</Empty>
    : from === to ? <Empty>Pick two different versions to compare.</Empty>
      : diff.error ? <Empty>Could not compare the versions: {String(diff.error.message ?? '')}</Empty>
        : !diff.data ? <Empty>Comparing contracts…</Empty>
          : !groups.length ? <Empty>No change between {from} and {to} that clients could notice.</Empty>
            : groups.map((g) => (
              <div key={g.key} className={`diff-ep is-${g.worst}`}>
                <div className="diff-ep__h">
                  <Method m={g.method} /><span className="mono diff-ep__path">{g.path}</span>
                  <span className="sp" /><span className="faint small">{g.items.length} change{g.items.length > 1 ? 's' : ''}</span>
                </div>
                {g.items.map((c, i) => (
                  <div key={i} className={`diff-row is-${c.severity}`}>
                    <Chip cls={SEV[c.severity].cls}>{SEV[c.severity].label}</Chip>
                    <div className="diff-row__body">
                      <div>{c.message}</div>
                      <div className="mono faint">{c.where || 'operation'} · <span title="Rule">{c.rule}</span></div>
                    </div>
                  </div>
                ))}
              </div>
            ))

  return (
    <>
      <div className="ph">
        <div className="t"><h2>Contract comparison</h2><div className="muted">Review the semantic changes between two imported versions.</div></div>
        <span className="sp" /><Link className={buttonClass({ variant: 'outline' })} to={`/apis/${a.slug}/versions`}>Back to versions</Link>
      </div>
      <section className="card martia-card martia-card--flush pad">
        <div className="row wrap" style={{ gap: 12 }}>
          <label className="f" style={{ minWidth: 190 }}>From{select('from', from)}</label>
          <span className="faint" style={{ paddingTop: 22 }}>→</span>
          <label className="f" style={{ minWidth: 190 }}>To{select('to', to)}</label>
          <span className="sp" /><Chip>Semantic diff</Chip>
        </div>
      </section>
      <div className="diff-layout">
        <Card
          className="diff-card"
          title={<span className="diff-title"><span className="mono">{from}</span><span className="faint">→</span><span className="mono">{to}</span></span>}
          action={diff.data && <span className="row" style={{ gap: 6 }}>
            {diff.data.breaking > 0 && <Chip cls="bad">{diff.data.breaking} breaking</Chip>}
            {diff.data.warnings > 0 && <Chip cls="tone-warn">{diff.data.warnings} to review</Chip>}
            {compatible > 0 && <Chip cls="tone-ok">{compatible} compatible</Chip>}
            <Chip>{groups.length} endpoint{groups.length === 1 ? '' : 's'}</Chip>
          </span>}
        >
          {body}
        </Card>
        <PublishCheck a={a} breaking={diff.data?.breaking ?? 0} warnings={diff.data?.warnings ?? 0} total={total} />
      </div>
      {from !== to && <ContractDiff api={a} from={from} to={to} fixed />}
    </>
  )
}
