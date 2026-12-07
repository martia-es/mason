import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Icon, Select, cx } from '../../components/ui'
import { useApis, useBindings } from '../../data/queries'
import { Crumb } from '../../layout/AppShell'
import { NotFound } from '../../layout/ApiLayout'
import { DocsPanel, EnvPanel } from './Panels'
import Workbench from './Workbench'
import { endpointHits, freshDraft, hitKey, type Draft, type Hit } from './model'
import { useSession } from './session'
import { closeTab, emptyLayout, moveTab, openTab, type DropTo } from './layout'
import { buttonClass } from '@martia_es/react'

const METHODS = ['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE']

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
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(apis.map((x) => x.slug)))
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const { side, set, envByApi, pickEnv } = useSession()
  const a = slug ? apis.find((x) => x.slug === slug) : undefined
  const bindings = useBindings(slug ?? '')

  const version = params.get('v')
  const hits = useMemo(() => endpointHits(apis, slug, version, q, method), [apis, slug, version, q, method])
  const allHits = useMemo(() => endpointHits(apis, slug, version, '', ''), [apis, slug, version])
  const byKey = useMemo(() => new Map(allHits.map((x) => [hitKey(x), x])), [allHits])
  const selKey = params.get('sel')
  const [layout, setLayout] = useState(emptyLayout)
  const [dragging, setDragging] = useState(false)
  const focused = layout.panes[layout.focus]
  const key = focused?.active ?? ''
  const h: Hit | undefined = byKey.get(key)

  // First paint: open the endpoint from the URL (or the first one) as the initial tab.
  useEffect(() => {
    if (layout.panes.some((p) => p.tabs.length)) return
    const first = (selKey && byKey.has(selKey) ? selKey : allHits[0] && hitKey(allHits[0]))
    if (first) setLayout((l) => openTab(l, first))
  }, [layout, selKey, byKey, allHits])
  // Keep the URL pointing at the active tab, so it is still linkable.
  useEffect(() => {
    if (key && key !== selKey) { const n = new URLSearchParams(params); n.set('sel', key); setParams(n, { replace: true }) }
  }, [key, selKey, params, setParams])

  const groups = useMemo(() => {
    const g: Record<string, Hit[]> = {}
    hits.forEach((x) => (g[x.a.slug] ||= []).push(x))
    return g
  }, [hits])

  useEffect(() => {
    setCollapsed((current) => {
      const next = new Set(current)
      apis.forEach((api) => next.add(api.slug))
      return next
    })
  }, [apis])

  if (slug && !a) return <div className="page"><NotFound what="API" /></div>

  const select = (k: string) => setLayout((l) => openTab(l, k))
  const draft = drafts[key] ?? (h ? freshDraft(h.o) : { vals: {}, kind: 'json' as const, tab: '' })
  const setDraft = (d: Draft) => setDrafts((all) => ({ ...all, [key]: d }))

  const hrefOf = (k: string) => { const n = new URLSearchParams(params); n.set('sel', k); return `?${n}` }
  const drop = (k: string, to: DropTo) => { setDragging(false); if (byKey.has(k)) setLayout((l) => moveTab(l, k, to)) }
  const item = (x: Hit) => (
    <a key={hitKey(x)} href={hrefOf(hitKey(x))} className={cx('ep-item', hitKey(x) === key && 'on')} title={x.o.summary || x.o.path}
      draggable onDragStart={(e) => { e.dataTransfer.setData('text/mason-tab', hitKey(x)); e.dataTransfer.effectAllowed = 'move'; setDragging(true) }} onDragEnd={() => setDragging(false)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return // let the browser open a new tab/window
        e.preventDefault(); select(hitKey(x))
      }}
      style={{ width: '100%', textAlign: 'left', color: 'inherit', textDecoration: 'none' }}>
      <span className={cx('m', x.o.method)}>{x.o.method}</span><span className="mono ell">{x.o.path}</span>
    </a>
  )

  const envSel = h ? (envByApi[h.a.slug] ?? bindings[0]?.name ?? '') : ''

  return (
    <>
      {!slug && (
        <>
          <Crumb items={[{ to: '/catalog', label: 'Catalog' }, { label: 'Endpoints' }]} />
          <div className="apihead plain"><div className="ah-top"><h1>Endpoints</h1><span className="muted">Search and try every operation in the catalog.</span></div></div>
        </>
      )}
      <div className="ws">
        <aside className="ep-tree">
          <div className="ep-th">
            {!slug && (
              <Select className="input" aria-label="API" value="" onChange={(e) => e.target.value && navigate(`/apis/${e.target.value}/try`)}>
                <option value="">All APIs</option>
                {[...apis].sort((x, y) => x.name.localeCompare(y.name)).map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
              </Select>
            )}
            <label className="bigsearch">{Icon.search()}<input placeholder="Search endpoints" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" /></label>
            <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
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
            <div className="ep-panes">
              {layout.panes.map((pane, pi) => (
                <div key={pi} className={cx('ep-pane', pi === layout.focus && layout.panes.length > 1 && 'focus')} onMouseDownCapture={() => setLayout((l) => (l.focus === pi ? l : { ...l, focus: pi }))}>
                  <div className="ep-tabs" role="tablist"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.getData('text/mason-tab'), { pane: pi }) }}>
                    {pane.tabs.map((k) => {
                      const x = byKey.get(k)
                      if (!x) return null
                      return (
                        <div key={k} role="tab" aria-selected={k === pane.active} className={cx('ep-tab', k === pane.active && 'on')} title={`${x.a.name} · ${x.o.summary || x.o.path}`}
                          draggable onDragStart={(e) => { e.dataTransfer.setData('text/mason-tab', k); e.dataTransfer.effectAllowed = 'move'; setDragging(true) }} onDragEnd={() => setDragging(false)}
                          onClick={() => select(k)} onAuxClick={(e) => { if (e.button === 1) setLayout((l) => closeTab(l, k)) }}>
                          <span className={cx('m', x.o.method)}>{x.o.method}</span><span className="mono ell">{x.o.path}</span>
                          <button className="ep-x" aria-label={`Close ${x.o.method} ${x.o.path}`} onClick={(e) => { e.stopPropagation(); setLayout((l) => closeTab(l, k)) }}>×</button>
                        </div>
                      )
                    })}
                  </div>
                  <div className="ep-pbody">
                    {pane.tabs.map((k) => {
                      const x = byKey.get(k)
                      if (!x) return null
                      const d = drafts[k] ?? freshDraft(x.o)
                      return (
                        <div key={k} className="ep-tabpane" hidden={k !== pane.active}>
                          <Workbench h={x} single={!!slug} side={side} onSide={(sd) => set({ side: sd })} draft={d} setDraft={(nd) => setDrafts((all) => ({ ...all, [k]: nd }))} />
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              {dragging && (
                <div className="ep-drop" aria-hidden>
                  {layout.panes.length === 1
                    ? (['left', 'right'] as const).map((sd) => (
                        <div key={sd} className="ep-zone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.getData('text/mason-tab'), { split: sd }) }}>
                          <span>Open on the {sd}</span>
                        </div>
                      ))
                    : layout.panes.map((_, pi) => (
                        <div key={pi} className="ep-zone" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); drop(e.dataTransfer.getData('text/mason-tab'), { pane: pi }) }}>
                          <span>Move here</span>
                        </div>
                      ))}
                </div>
              )}
            </div>
            {side && (
              <aside className="ep-docs" aria-label={side === 'env' ? 'Environments' : 'Documentation'}>
                {side === 'env'
                  ? <EnvPanel h={h} sel={editEnv || envSel} onSel={(n) => { setEditEnv(n); if (bindings.some((b) => b.name === n)) pickEnv(h.a.slug, n) }} onClose={() => set({ side: null })} />
                  : <DocsPanel h={h} draft={draft} setDraft={setDraft} onClose={() => set({ side: null })} />}
              </aside>
            )}
          </>
        ) : (
          <section className="ep-main"><div className="empty" style={{ margin: 'auto' }}><h3>No endpoint selected.</h3><p className="muted">Pick an endpoint on the left, or clear the search.</p><Link className={buttonClass({ variant: 'outline' })} to="/catalog">Back to the catalog</Link></div></section>
        )}
      </div>
    </>
  )
}
