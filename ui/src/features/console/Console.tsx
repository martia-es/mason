import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Icon, cx } from '../../components/ui'
import { useApis, useBindings } from '../../data/queries'
import { Crumb } from '../../layout/AppShell'
import { NotFound } from '../../layout/ApiLayout'
import { DocsPanel, EnvPanel } from './Panels'
import Workbench from './Workbench'
import { endpointHits, hitKey, type Draft, type Hit } from './model'
import { useSession } from './session'

const METHODS = ['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE']
const freshDraft = (): Draft => ({ vals: {}, kind: 'json', tab: '' })

/**
 * Try API. Used inside an API (`/apis/:slug/try`) and across the whole catalog (`/endpoints`).
 * The selected endpoint lives in the URL (`?sel=slug:index`), so every view is linkable.
 */
export default function Console() {
  const { slug } = useParams()
  return <ConsoleView key={slug ?? 'all'} slug={slug} />
}

function ConsoleView({ slug }: { slug?: string }) {
  const apis = useApis()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [editEnv, setEditEnv] = useState('')
  const [q, setQ] = useState('')
  const [method, setMethod] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const { side, set, envByApi, pickEnv } = useSession()
  const a = slug ? apis.find((x) => x.slug === slug) : undefined
  const bindings = useBindings(slug ?? '')

  const version = params.get('v')
  const hits = useMemo(() => endpointHits(apis, slug, version, q, method), [apis, slug, version, q, method])
  const selKey = params.get('sel')
  const h: Hit | undefined = hits.find((x) => hitKey(x) === selKey) ?? hits[0]

  const groups = useMemo(() => {
    const g: Record<string, Hit[]> = {}
    hits.forEach((x) => (g[x.a.slug] ||= []).push(x))
    return g
  }, [hits])

  if (slug && !a) return <div className="page"><NotFound what="API" /></div>

  const select = (key: string) => {
    const next = new URLSearchParams(params)
    next.set('sel', key)
    setParams(next, { replace: true })
  }
  const key = h ? hitKey(h) : ''
  const draft = drafts[key] ?? freshDraft()
  const setDraft = (d: Draft) => setDrafts((all) => ({ ...all, [key]: d }))

  const item = (x: Hit) => (
    <button key={hitKey(x)} className={cx('ep-item', h && hitKey(x) === key && 'on')} title={x.o.summary || x.o.path} onClick={() => select(hitKey(x))}
      style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer', textAlign: 'left', font: 'inherit' }}>
      <span className={cx('m', x.o.method)}>{x.o.method}</span><span className="mono ell">{x.o.path}</span>
    </button>
  )

  const envSel = h ? (envByApi[h.a.slug] ?? bindings[0]?.name ?? '') : ''

  return (
    <>
      {!slug && (
        <>
          <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Endpoints' }]} />
          <div className="apihead plain"><div className="ah-top"><h1>Endpoints</h1><span className="muted">Search and try every operation in the catalog.</span></div></div>
        </>
      )}
      <div className="ws">
        <aside className="ep-tree">
          <div className="ep-th">
            {!slug && (
              <select className="input" aria-label="API" value="" onChange={(e) => e.target.value && navigate(`/apis/${e.target.value}/try`)}>
                <option value="">All APIs</option>
                {[...apis].sort((x, y) => x.name.localeCompare(y.name)).map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
              </select>
            )}
            <label className="bigsearch">{Icon.search()}<input placeholder="Search endpoints" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></label>
            <div className="row" style={{ gap: 3, flexWrap: 'nowrap' }}>
              {METHODS.map((m) => (
                <button key={m} className={cx('dom', method === m && 'on')} style={{ height: 24, padding: '0 6px', fontSize: 11, textTransform: 'none' }} onClick={() => setMethod(m)}>{m || 'All'}</button>
              ))}
            </div>
          </div>
          <div className="ep-list">
            {!hits.length && <div className="pad muted">No endpoints match.</div>}
            {slug ? hits.map(item) : Object.keys(groups).map((s) => {
              const shut = collapsed.has(s)
              return (
                <div key={s}>
                  <button className="ep-grp" onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(s)) n.delete(s); else n.add(s); return n })}>
                    <span>{shut ? '▸' : '▾'}</span>{apis.find((x) => x.slug === s)!.name}<em>{groups[s].length}</em>
                  </button>
                  {!shut && groups[s].map(item)}
                </div>
              )
            })}
          </div>
        </aside>
        {h ? (
          <>
            <Workbench key={key} h={h} single={!!slug} side={side} onSide={(s) => set({ side: s })} draft={draft} setDraft={setDraft} />
            {side && (
              <aside className="ep-docs" aria-label={side === 'env' ? 'Environments' : 'Documentation'}>
                {side === 'env'
                  ? <EnvPanel h={h} sel={editEnv || envSel} onSel={(n) => { setEditEnv(n); if (bindings.some((b) => b.name === n)) pickEnv(h.a.slug, n) }} onClose={() => set({ side: null })} />
                  : <DocsPanel h={h} draft={draft} setDraft={setDraft} onClose={() => set({ side: null })} />}
              </aside>
            )}
          </>
        ) : (
          <section className="ep-main"><div className="empty" style={{ margin: 'auto' }}><h3>No endpoint selected.</h3><p className="muted">Pick an endpoint on the left, or clear the search.</p><Link className="btn sec" to="/">Back to the catalog</Link></div></section>
        )}
      </div>
    </>
  )
}
