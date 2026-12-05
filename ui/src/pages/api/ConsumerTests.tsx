import { useMemo, useState, type ReactNode } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { Banner, Card, Chip, Method, cx } from '../../components/ui'
import {
  canManageConsumerTests, qkConsumerTests, queryClient, useApproveConsumerTest, useBindings, useConsumerTests, useDeleteConsumerTest, useSubmitConsumerTest, useTeams,
} from '../../data/queries'
import { toast } from '../../components/overlay'
import { repo } from '../../data/repository'
import { latestPub } from '../../domain/rules'
import type { Api, FieldRow, Operation } from '../../domain/types'
import { ValueForm } from './ValueForm'
import type { ConsumerTestCase, ConsumerTestInput } from '../../data/repository'
import { useCurrentUser } from '../../auth/useCurrentUser'

const SAMPLE_SIZE = 20
const HAS_BODY = new Set(['POST', 'PUT', 'PATCH'])
const opKey = (op: Pick<Operation, 'method' | 'path'>) => `${op.method} ${op.path}`
const pretty = (v: unknown) => JSON.stringify(v ?? null, null, 2)
const pathParamNames = (path: string) => [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
const exampleText = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v))
const asMethod = (m: string) => m as Operation['method']

export default function ConsumerTests() {
  const api = useOutletContext<Api>()
  if (!canManageConsumerTests()) {
    return <Card title="Consumer tests"><div className="b"><Banner>Consumer tests need the catalog service. Run <span className="mono">make dev</span> instead of the mock.</Banner></div></Card>
  }
  if (!api.ops.length) {
    return <Card title="Consumer tests"><div className="empty"><h3>Nothing to test yet</h3><p className="muted">This API has no operations in its contract.</p></div></Card>
  }
  return (
    <div className="stack" style={{ gap: 14 }}>
      <CaseList api={api} />
      <Editor api={api} />
    </div>
  )
}

// ── Saved tests ────────────────────────────────────────────────────────────

type Filter = 'pending' | 'approved' | 'all'

function CaseList({ api }: { api: Api }) {
  const currentUser = useCurrentUser()
  const tests = useConsumerTests(api.slug)
  const teams = useTeams()
  const isOwner = teams.some((t) => t.slug === api.owner)
  const approve = useApproveConsumerTest(api.slug)
  const remove = useDeleteConsumerTest(api.slug)
  const all = tests.data ?? []
  const pending = all.filter((t) => !t.approved)
  const approved = all.filter((t) => t.approved)
  // The bell's "tests to review" notification lands here with ?filter=pending.
  const [params] = useSearchParams()
  const [filter, setFilter] = useState<Filter>(() => (['pending', 'approved'].includes(params.get('filter') ?? '') ? params.get('filter') as Filter : 'all'))
  const shown = filter === 'pending' ? pending : filter === 'approved' ? approved : [...pending, ...approved]
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const selected = shown.filter((t) => picked.has(t.id))
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allPicked = shown.length > 0 && selected.length === shown.length
  const runBulk = async (what: 'approve' | 'remove') => {
    const targets = what === 'approve' ? selected.filter((t) => !t.approved) : selected
    if (!targets.length) return
    setBulkBusy(true)
    const results = await Promise.allSettled(targets.map((t) => (what === 'approve' ? repo().consumerTests!.approve(api.slug, t.id) : repo().consumerTests!.remove(api.slug, t.id))))
    setBulkBusy(false)
    const failed = results.filter((r) => r.status === 'rejected').length
    const done = targets.length - failed
    toast(`${done} ${done === 1 ? 'test' : 'tests'} ${what === 'approve' ? 'approved' : 'deleted'}${failed ? `, ${failed} failed` : ''}`)
    setPicked(new Set())
    void queryClient.invalidateQueries({ queryKey: qkConsumerTests(api.slug) })
  }

  return (
    <Card
      title="Consumer tests"
      action={all.length > 0 && (
        <div className="seg" role="tablist" aria-label="Filter tests">
          {([['all', 'All', all.length], ['pending', 'To review', pending.length], ['approved', 'Approved', approved.length]] as const).map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={cx(filter === k && 'on')} style={{ height: 30 }} onClick={() => setFilter(k)}>
              {label} <span className="faint">{n}</span>
            </button>
          ))}
        </div>
      )}
    >
      <div className="b stack" style={{ gap: 12 }}>
        <p className="help" style={{ margin: 0 }}>
          Requests other teams rely on. Once the API team approves them, CI replays up to {SAMPLE_SIZE} before each release, and a failure blocks it.
          {approved.length > 0 && <> {Math.min(approved.length, SAMPLE_SIZE)} of {approved.length} approved run per release.</>}
        </p>
        {isOwner && pending.length > 0 && filter !== 'pending' && (
          <Banner kind="warn">
            <div className="row wrap" style={{ gap: 10 }}>
              <span><b>{pending.length} {pending.length === 1 ? 'test needs' : 'tests need'} your review.</b> Only approved tests run in CI.</span>
              <button className="btn sec sm" onClick={() => setFilter('pending')}>Review</button>
            </div>
          </Banner>
        )}
      </div>

      {tests.isPending ? <Row muted>Loading tests…</Row>
        : tests.isError ? <div className="b"><Banner kind="bad">Could not load the tests: {tests.error.message}</Banner></div>
        : !all.length ? <Row muted>No tests yet. Add the first one below.</Row>
        : !shown.length ? <Row muted>{filter === 'pending' ? 'Nothing to review.' : 'No approved tests yet.'}</Row>
        : <>
          {isOwner && (
            <div className={cx('ct-bulkbar', selected.length > 0 && 'on')}>
              <label className="row" style={{ gap: 8 }}>
                <input type="checkbox" aria-label="Select all shown tests" checked={allPicked} ref={(el) => { if (el) el.indeterminate = selected.length > 0 && !allPicked }}
                  onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map((t) => t.id)))} />
                <span className="small">{selected.length ? `${selected.length} selected` : 'Select tests to approve or delete them together'}</span>
              </label>
              {selected.length > 0 && (
                <>
                  <span className="sp" />
                  <button className="btn pri sm" disabled={bulkBusy || !selected.some((t) => !t.approved)} onClick={() => runBulk('approve')}>
                    Approve {selected.filter((t) => !t.approved).length || ''}
                  </button>
                  <button className="btn sec sm" disabled={bulkBusy} onClick={() => runBulk('remove')}>Delete {selected.length}</button>
                  <button className="btn ghost sm" onClick={() => setPicked(new Set())}>Clear</button>
                </>
              )}
            </div>
          )}
          {shown.map((test) => (
          <CaseRow
            key={test.id}
            selected={isOwner ? picked.has(test.id) : undefined}
            onSelect={() => toggle(test.id)}
            test={test}
            op={api.ops.find((o) => o.method === test.method && o.path === test.path)}
            canApprove={isOwner && !test.approved}
            canDelete={isOwner || test.submitted_by === currentUser.subject}
            busy={(approve.isPending && approve.variables === test.id) || (remove.isPending && remove.variables === test.id)}
            onApprove={() => approve.mutate(test.id)}
            onDelete={() => remove.mutate(test.id)}
          />
          ))}
        </>}
    </Card>
  )
}

const Row = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <div className={cx('pad', muted && 'muted')} style={{ borderTop: '1px solid var(--line)', padding: '16px 22px' }}>{children}</div>
)

function CaseRow({ test, op, canApprove, canDelete, busy, onApprove, onDelete, selected, onSelect }: {
  selected?: boolean; onSelect: () => void
  test: ConsumerTestCase; op?: Operation; canApprove: boolean; canDelete: boolean; busy: boolean; onApprove: () => void; onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { path_params, query, body } = test.request
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <div className="tr" style={{ gridTemplateColumns: `${selected === undefined ? '' : 'auto '}minmax(0,1fr) auto auto`, borderTop: 0, padding: '8px 22px' }}>
        {selected !== undefined && <input type="checkbox" aria-label={`Select ${test.method} ${test.path}`} checked={selected} onChange={onSelect} />}
        <button className="row ct-plain" style={{ gap: 10, minWidth: 0 }} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className="faint" aria-hidden style={{ width: 10 }}>{open ? '▾' : '▸'}</span>
          <Method m={asMethod(test.method)} />
          <span className="mono ell">{fillPath(test.path, path_params)}</span>
          <span className="faint small" style={{ flex: 'none' }}>→ {test.expected_status}</span>
          {op?.summary && <span className="muted small ell">{op.summary}</span>}
        </button>
        <Chip cls={cx('dot', test.approved ? 'c-mint' : 'c-sand')}>{test.approved ? 'Approved' : 'To review'}</Chip>
        <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
          {confirming ? (
            <>
              <span className="small muted">Delete?</span>
              <button className="btn sec sm" disabled={busy} onClick={onDelete}>Delete</button>
              <button className="btn ghost sm" onClick={() => setConfirming(false)}>Cancel</button>
            </>
          ) : (
            <>
              {canApprove && <button className="btn pri sm" disabled={busy} onClick={onApprove}>Approve</button>}
              {canDelete && <button className="btn ghost sm" disabled={busy} onClick={() => setConfirming(true)}>Delete</button>}
            </>
          )}
        </span>
      </div>
      {open && (
        <div className="ct-pair" style={{ padding: `0 22px 16px ${selected === undefined ? 42 : 68}px` }}>
          <JsonBlock label="Request" value={{ ...(Object.keys(query).length ? { query } : {}), ...(body !== null && body !== undefined ? { body } : {}) }} />
          <JsonBlock label={`Expected · HTTP ${test.expected_status}`} value={test.expected_body} />
          <span className="faint small" style={{ gridColumn: '1 / -1' }}>Added by {test.submitted_by}{test.created_at && ` on ${new Date(test.created_at).toLocaleDateString()}`}</span>
        </div>
      )}
    </div>
  )
}

const JsonBlock = ({ label, value }: { label: string; value: unknown }) => (
  <div className="stack" style={{ gap: 6, minWidth: 0 }}>
    <span className="lbl">{label}</span>
    <pre className="mono small ct-pre">{pretty(value)}</pre>
  </div>
)

const fillPath = (path: string, params: Record<string, string>) =>
  path.replace(/\{([^}]+)\}/g, (m, name: string) => (params[name] ? encodeURIComponent(params[name]) : m))

// ── Editor: one screen, endpoint on the left, request and expected response on the right ──

/** Editable state for one operation, prefilled from the contract's examples when it has them. */
function draftFor(op: Operation) {
  const docParams = op.doc?.params ?? []
  const success = op.doc?.responses.find((r) => /^2\d\d$/.test(r.status))
  return {
    pathParams: Object.fromEntries(pathParamNames(op.path).map((n) => [n, exampleText(docParams.find((p) => p.loc === 'path' && p.name === n)?.example)])),
    query: Object.fromEntries(docParams.filter((p) => p.loc === 'query').map((p) => [p.name, exampleText(p.example)])),
    body: HAS_BODY.has(op.method) ? pretty(op.doc?.body?.example ?? {}) : '',
    status: success?.status ?? '200',
    expected: pretty(success?.example ?? {}),
  }
}
type Draft = ReturnType<typeof draftFor>

/** `undefined` = valid (empty means null), string = the parser's complaint. */
function jsonProblem(text: string): string | undefined {
  if (!text.trim()) return undefined
  try { JSON.parse(text); return undefined } catch (e) { return (e as Error).message.replace(/^JSON\.parse: /, '') }
}
const parseOrNull = (text: string) => (text.trim() ? JSON.parse(text) as unknown : null)

function problemsOf(op: Operation, d: Draft) {
  const missing = Object.entries(d.pathParams).filter(([, v]) => !v.trim()).map(([k]) => k)
  const status = Number(d.status)
  return {
    path: missing.length ? `Fill in ${missing.join(', ')}` : undefined,
    body: HAS_BODY.has(op.method) ? jsonProblem(d.body) : undefined,
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? undefined : 'Use an HTTP status code',
    expected: jsonProblem(d.expected),
  }
}

function toInput(op: Operation, d: Draft): ConsumerTestInput {
  return {
    method: op.method,
    path: op.path,
    path_params: d.pathParams,
    query: Object.fromEntries(Object.entries(d.query).filter(([, v]) => v.trim())),
    body: HAS_BODY.has(op.method) ? parseOrNull(d.body) : null,
    expected_status: Number(d.status),
    expected_body: parseOrNull(d.expected),
  }
}

/** A test being written: several can exist for the same endpoint (e.g. found → 200, missing → 404). */
interface CaseDraft extends Draft { id: string; key: string; touched: boolean }
let caseSeq = 0
const newCase = (op: Operation, from?: Draft): CaseDraft => ({ ...structuredClone(from ?? draftFor(op)), id: `c${++caseSeq}`, key: opKey(op), touched: Boolean(from) })

/** "petId=10 · status=sold → 404": enough to tell the cases of one endpoint apart. */
function caseLabel(c: Draft) {
  const inputs = [...Object.entries(c.pathParams), ...Object.entries(c.query)].filter(([, v]) => v.trim()).map(([k, v]) => `${k}=${v}`)
  return `${inputs.length ? `${inputs.join(' · ')} ` : ''}→ ${c.status || '?'}`
}

function Editor({ api }: { api: Api }) {
  const submit = useSubmitConsumerTest(api.slug)
  const bindings = useBindings(api.slug)
  const opOf = (key: string) => api.ops.find((o) => opKey(o) === key) ?? api.ops[0]
  // Every case being written, for every endpoint; switching endpoint or mode never loses one.
  const [cases, setCases] = useState<CaseDraft[]>(() => api.ops.map((o) => newCase(o)))
  const [activeId, setActiveId] = useState(() => cases[0].id)
  const [mode, setMode] = useState<'one' | 'many'>('one')
  // The endpoint on screen: after saving or discarding the active case, stay on it.
  const [activeKey, setActiveKey] = useState(() => cases[0].key)
  const active = cases.find((c) => c.id === activeId) ?? cases.find((c) => c.key === activeKey) ?? cases[0]
  const op = opOf(active.key)
  const siblings = cases.filter((c) => c.key === active.key)

  const update = (id: string, patch: Partial<Draft>) => setCases((all) => all.map((c) => (c.id === id ? { ...c, ...patch, touched: true } : c)))
  const set = (patch: Partial<Draft>) => update(active.id, patch)
  const addCase = (key: string, from?: Draft, after?: string) => {
    const c = newCase(opOf(key), from)
    setCases((all) => { const i = all.findIndex((x) => x.id === (after ?? [...all].reverse().find((y) => y.key === key)?.id)); const n = [...all]; n.splice(i + 1, 0, c); return n })
    return c.id
  }
  /** Drops cases; an endpoint left with none gets a fresh one from the contract. */
  const dropCases = (ids: string[]) => setCases((all) => {
    const kept = all.filter((c) => !ids.includes(c.id))
    const refills = api.ops.filter((o) => !kept.some((c) => c.key === opKey(o))).map((o) => newCase(o))
    return [...kept, ...refills]
  })
  const pickEndpoint = (key: string) => { setActiveKey(key); const first = cases.find((c) => c.key === key); setActiveId(first ? first.id : addCase(key)); setCapture({}) }

  const problems = problemsOf(op, active)
  const blocking = Object.values(problems).find(Boolean)
  const hasBody = HAS_BODY.has(op.method)
  const docQuery = (op.doc?.params ?? []).filter((p) => p.loc === 'query')
  const statuses = (op.doc?.responses ?? []).filter((r) => /^\d{3}$/.test(r.status))

  const [env, setEnv] = useState(bindings[0]?.name ?? '')
  const [capture, setCapture] = useState<{ busy?: boolean; note?: string; bad?: boolean }>({})
  const canCapture = Boolean(repo().tryOperation && env)
  const version = (latestPub(api) ?? api.versions[0])?.v

  const captureResponse = async () => {
    if (problems.path || problems.body || !version) return
    setCapture({ busy: true })
    try {
      const input = toInput(op, active)
      const out = await repo().tryOperation!({
        slug: api.slug, version, env, method: op.method, path: op.path, pathParams: input.path_params,
        query: input.query as Record<string, string>, headers: {}, ...(hasBody ? { body: input.body } : {}),
      })
      let body: unknown = out.body
      try { body = out.body ? JSON.parse(out.body) : null } catch { /* plain text stays a string */ }
      set({ status: String(out.status), expected: pretty(body) })
      setCapture({ note: `Filled from ${env}: HTTP ${out.status} in ${out.ms} ms. Trim it to the fields your app reads.` })
    } catch (e) {
      setCapture({ note: `Could not reach ${env}: ${e instanceof Error ? e.message : String(e)}`, bad: true })
    }
  }

  const save = () => {
    if (blocking) return
    const id = active.id
    submit.mutate(toInput(op, active), {
      onSuccess: () => {
        const next = siblings.find((c) => c.id !== id)
        dropCases([id])
        setActiveId(next?.id ?? '') // '' falls back to the endpoint's fresh case
        setCapture({})
      },
    })
  }

  return (
    <Card
      title="Add tests"
      action={(
        <div className="seg" role="tablist" aria-label="How to add tests">
          <button role="tab" aria-selected={mode === 'one'} className={cx(mode === 'one' && 'on')} style={{ height: 30 }} onClick={() => setMode('one')}>Editor</button>
          <button role="tab" aria-selected={mode === 'many'} className={cx(mode === 'many' && 'on')} style={{ height: 30 }} onClick={() => setMode('many')}>All at once</button>
        </div>
      )}
    >
      {mode === 'many' ? (
        <BulkFromContract
          api={api}
          cases={cases}
          update={update}
          addCase={addCase}
          dropCases={dropCases}
          onEdit={(id) => { setActiveId(id); setActiveKey(cases.find((c) => c.id === id)?.key ?? activeKey); setCapture({}); setMode('one') }}
        />
      ) : (
      <div className="ct-editor">
        <EndpointList ops={api.ops} selected={active.key} cases={cases} onPick={pickEndpoint} />

        <div className="stack" style={{ gap: 16, padding: 22, minWidth: 0 }}>
          {/* The cases of this endpoint, as tabs. */}
          <div className="ct-cases" role="tablist" aria-label="Test cases for this endpoint">
            {siblings.map((c, i) => (
              <span key={c.id} className={cx('ct-case', c.id === active.id && 'on')}>
                <button role="tab" aria-selected={c.id === active.id} onClick={() => { setActiveId(c.id); setCapture({}) }}>
                  <span className="faint">#{i + 1}</span> <span className="mono">{caseLabel(c)}</span>
                </button>
                {siblings.length > 1 && <button className="ct-case-x" aria-label={`Discard case ${i + 1}`} title="Discard this case" onClick={() => { if (c.id === active.id) setActiveId(siblings.find((x) => x.id !== c.id)!.id); dropCases([c.id]) }}>×</button>}
              </span>
            ))}
            <button className="vf-add" onClick={() => setActiveId(addCase(active.key, undefined, siblings[siblings.length - 1].id))} title="A new case from the contract's examples">+ New case</button>
            <button className="vf-add" onClick={() => setActiveId(addCase(active.key, active, active.id))} title="Copy this case and change what differs">Duplicate</button>
          </div>

          {/* The request line updates as parameters are typed. */}
          <div className="ct-url">
            <Method m={op.method} />
            <span className="mono" style={{ overflowWrap: 'anywhere' }}>
              {op.path.split(/(\{[^}]+\})/).map((part, i) => {
                const name = /^\{(.+)\}$/.exec(part)?.[1]
                if (!name) return <span key={i}>{part}</span>
                const v = active.pathParams[name]
                return <b key={i} className={v ? '' : 'ct-hole'}>{v || part}</b>
              })}
              {Object.entries(active.query).filter(([, v]) => v.trim()).map(([k, v], i) => <span key={k} className="muted">{i ? '&' : '?'}{k}={v}</span>)}
            </span>
            {op.summary && <span className="muted small ell" style={{ marginLeft: 'auto' }}>{op.summary}</span>}
          </div>

          <Section title="When my app sends" hint={hasBody || pathParamNames(op.path).length || docQuery.length ? undefined : 'This endpoint takes no input.'}>
            {(pathParamNames(op.path).length > 0 || docQuery.length > 0) && (
              <div className="ct-params">
                {pathParamNames(op.path).map((name) => (
                  <label key={`p-${name}`} className="f">
                    <span>{name} <span className="faint">path</span></span>
                    <input className="input mono" value={active.pathParams[name]} onChange={(e) => set({ pathParams: { ...active.pathParams, [name]: e.target.value } })} />
                  </label>
                ))}
                {docQuery.map((p) => (
                  <label key={`q-${p.name}`} className="f" title={p.desc}>
                    <span>{p.name} <span className="faint">query{p.req ? '' : ' · optional'}</span></span>
                    <input className="input mono" placeholder={p.type} value={active.query[p.name] ?? ''} onChange={(e) => set({ query: { ...active.query, [p.name]: e.target.value } })} />
                  </label>
                ))}
              </div>
            )}
            {hasBody && (
              <BodyEditor key={`${active.id}-req`} label="Request body" text={active.body} rows={op.doc?.body?.fields ?? []} problem={problems.body} onChange={(body) => set({ body })} />
            )}
          </Section>

          <Section title="It expects back">
            <div className="stack" style={{ gap: 6 }}>
              <span className="lbl">Status</span>
              {statuses.length ? (
                <div className="ct-statuses" role="radiogroup" aria-label="Expected status">
                  {statuses.map((r) => (
                    <button key={r.status} type="button" role="radio" aria-checked={active.status === r.status} className={cx('ct-status', active.status === r.status && 'on', `s${r.status[0]}`)}
                      onClick={() => set({ status: r.status, expected: pretty(r.example ?? (active.status === r.status ? parseSafe(active.expected) : {})) })}>
                      <b className="mono">{r.status}</b><span className="ell">{r.description || 'No description'}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <input className={cx('input mono', problems.status && 'bad')} aria-label="Expected status" inputMode="numeric" value={active.status}
                  onChange={(e) => set({ status: e.target.value })} style={{ width: 100 }} />
              )}
            </div>
            <BodyEditor key={`${active.id}-res`} label="Response body" text={active.expected} rows={statuses.find((r) => r.status === active.status)?.fields ?? []}
              problem={problems.expected} onChange={(expected) => set({ expected })}
              hint="Keep only the fields your app reads: remove the rest with ×." />
          </Section>

          {capture.note && <p className={cx('small', capture.bad ? '' : 'muted')} style={{ margin: 0, color: capture.bad ? 'var(--danger)' : undefined }}>{capture.note}</p>}

          <div className="row wrap" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
            {repo().tryOperation && (bindings.length ? (
              <span className="row" style={{ gap: 6 }}>
                <button className="btn sec sm" disabled={!canCapture || capture.busy || Boolean(problems.path || problems.body)} onClick={captureResponse}
                  title="Sends this request and uses the real response as the expected one">
                  {capture.busy ? 'Sending…' : 'Fill from a real call'}
                </button>
                {bindings.length > 1 && (
                  <select className="input" aria-label="Environment" value={env} onChange={(e) => setEnv(e.target.value)} style={{ height: 30, width: 'auto' }}>
                    {bindings.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
                  </select>
                )}
                {bindings.length === 1 && <span className="faint small">on {env}</span>}
              </span>
            ) : <span className="faint small">Connect an environment to fill the response from a real call.</span>)}
            <span className="sp" />
            {blocking && <span className="small" style={{ color: 'var(--danger)' }}>{blocking}</span>}
            <button className="btn pri sm" disabled={Boolean(blocking) || submit.isPending} onClick={save}>
              {submit.isPending ? 'Saving…' : 'Save for review'}
            </button>
          </div>
        </div>
      </div>
      )}
    </Card>
  )
}

/** Every case in one table, grouped by endpoint: tick the ones to keep and save them together. */
function BulkFromContract({ api, cases, update, addCase, dropCases, onEdit }: {
  api: Api
  cases: CaseDraft[]
  update: (id: string, patch: Partial<Draft>) => void
  addCase: (key: string, from?: Draft, after?: string) => string
  dropCases: (ids: string[]) => void
  onEdit: (id: string) => void
}) {
  const tests = useConsumerTests(api.slug)
  const tested = new Set((tests.data ?? []).map((t) => `${t.method} ${t.path}`))
  const opOf = (key: string) => api.ops.find((o) => opKey(o) === key)!
  const rows = cases.map((c) => {
    const op = opOf(c.key)
    return { c, op, problem: Object.values(problemsOf(op, c)).find(Boolean) }
  })
  // By default: cases that are ready, for endpoints nobody has tested yet. New cases are picked as they're added.
  const [picked, setPicked] = useState<Set<string>>(() => new Set(rows.filter((r) => !r.problem && !tested.has(r.c.key)).map((r) => r.c.id)))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [progress, setProgress] = useState<{ done: number; total: number }>()
  const chosen = rows.filter((r) => picked.has(r.c.id))
  const ready = chosen.filter((r) => !r.problem)
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allPicked = rows.length > 0 && chosen.length === rows.length
  const another = (c: CaseDraft) => { const id = addCase(c.key, c, c.id); setPicked((p) => new Set(p).add(id)) }

  const saveAll = async () => {
    setProgress({ done: 0, total: ready.length })
    const failed: Record<string, string> = {}
    const saved: string[] = []
    for (const [i, r] of ready.entries()) {
      try { await repo().consumerTests!.submit(api.slug, toInput(r.op, r.c)); saved.push(r.c.id) } catch (e) { failed[r.c.id] = e instanceof Error ? e.message : String(e) }
      setProgress({ done: i + 1, total: ready.length })
    }
    setProgress(undefined)
    setErrors(failed)
    dropCases(saved)
    setPicked((p) => new Set([...p].filter((k) => !saved.includes(k))))
    toast(`${saved.length} ${saved.length === 1 ? 'test' : 'tests'} sent for review${Object.keys(failed).length ? `, ${Object.keys(failed).length} failed` : ''}`)
    void queryClient.invalidateQueries({ queryKey: qkConsumerTests(api.slug) })
  }

  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <div className="ct-bulkbar">
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" aria-label="Select all cases" checked={allPicked} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allPicked }}
            onChange={() => setPicked(allPicked ? new Set() : new Set(rows.map((r) => r.c.id)))} />
          <span className="small muted">Built from the contract's examples. Use <b>+ case</b> to test the same endpoint with other values, e.g. an id that doesn't exist → 404.</span>
        </label>
      </div>
      {rows.map(({ c, op, problem }, idx) => {
        const statuses = (op.doc?.responses ?? []).filter((r) => /^\d{3}$/.test(r.status))
        const params = pathParamNames(op.path)
        const firstOfEndpoint = idx === 0 || rows[idx - 1].c.key !== c.key
        const siblings = rows.filter((r) => r.c.key === c.key).length
        return (
          <div key={c.id} className={cx('ct-bulkrow', picked.has(c.id) && 'on', !firstOfEndpoint && 'more')}>
            <input type="checkbox" aria-label={`Include ${c.key} ${caseLabel(c)}`} checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
            <span style={{ visibility: firstOfEndpoint ? 'visible' : 'hidden' }}><Method m={op.method} /></span>
            <div className="stack" style={{ gap: 4, minWidth: 0 }}>
              {firstOfEndpoint
                ? <span className="mono ell">{op.path}{op.summary && <span className="muted small" style={{ fontFamily: 'var(--sans, inherit)' }}> · {op.summary}</span>}</span>
                : <span className="faint small">another case of {op.path}</span>}
              {params.length > 0 && (
                <span className="row wrap" style={{ gap: 6 }}>
                  {params.map((name) => (
                    <label key={name} className="row" style={{ gap: 4 }}>
                      <span className="faint small mono">{name}</span>
                      <input className={cx('input mono', !c.pathParams[name]?.trim() && 'bad')} style={{ height: 28, width: 120 }} aria-label={`${c.key} ${name}`}
                        value={c.pathParams[name] ?? ''} onChange={(e) => update(c.id, { pathParams: { ...c.pathParams, [name]: e.target.value } })} />
                    </label>
                  ))}
                </span>
              )}
              {errors[c.id] && <span className="small" style={{ color: 'var(--danger)' }}>{errors[c.id]}</span>}
            </div>
            {statuses.length > 1 ? (
              <select className="input mono" aria-label={`${c.key} expected status`} style={{ height: 30, width: 86 }} value={c.status}
                onChange={(e) => update(c.id, { status: e.target.value, expected: pretty(statuses.find((r) => r.status === e.target.value)?.example ?? {}) })}>
                {statuses.map((r) => <option key={r.status} value={r.status}>{r.status}</option>)}
              </select>
            ) : <span className="mono small muted" style={{ width: 86, textAlign: 'center' }}>{c.status}</span>}
            <span className="small" style={{ width: 100, color: problem ? 'var(--danger)' : 'var(--faint)' }}>
              {problem ? (params.some((n) => !c.pathParams[n]?.trim()) ? 'Needs values' : 'Invalid') : tested.has(c.key) && firstOfEndpoint ? 'Has tests' : c.touched ? 'Edited' : 'Ready'}
            </span>
            <span className="row" style={{ gap: 2 }}>
              <button className="btn ghost sm" title="Add another case for this endpoint" onClick={() => another(c)}>+ case</button>
              <button className="btn ghost sm" onClick={() => onEdit(c.id)}>Edit</button>
              {siblings > 1 && <button className="vf-x" style={{ marginLeft: 0 }} aria-label={`Discard ${caseLabel(c)}`} onClick={() => dropCases([c.id])}>×</button>}
            </span>
          </div>
        )
      })}
      <div className="row" style={{ gap: 10, padding: '14px 22px', borderTop: '1px solid var(--line)' }}>
        {chosen.length > ready.length && <span className="small" style={{ color: 'var(--danger)' }}>{chosen.length - ready.length} selected still {chosen.length - ready.length === 1 ? 'needs' : 'need'} values and will be skipped</span>}
        <span className="sp" />
        {progress && <span className="small muted">Saving {progress.done}/{progress.total}…</span>}
        <button className="btn pri sm" disabled={!ready.length || Boolean(progress)} onClick={saveAll}>
          Save {ready.length} {ready.length === 1 ? 'test' : 'tests'} for review
        </button>
      </div>
    </div>
  )
}

function EndpointList({ ops, selected, cases, onPick }: { ops: Operation[]; selected: string; cases: CaseDraft[]; onPick: (key: string) => void }) {
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const shown = useMemo(() => ops.filter((o) => !q || `${opKey(o)} ${o.summary}`.toLowerCase().includes(q)), [ops, q])
  return (
    <div className="ct-ops">
      {ops.length > 6 && (
        <div style={{ padding: 10, borderBottom: '1px solid var(--line)' }}>
          <input className="input" style={{ height: 32 }} placeholder="Filter endpoints" aria-label="Filter endpoints" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      )}
      <div role="listbox" aria-label="Endpoints" style={{ overflow: 'auto', flex: 1 }}>
        {!shown.length && <div className="muted small" style={{ padding: 12 }}>No endpoint matches.</div>}
        {shown.map((o) => {
          const k = opKey(o)
          const mine = cases.filter((c) => c.key === k)
          return (
            <button key={k} role="option" aria-selected={k === selected} className={cx('ct-op', k === selected && 'on')} onClick={() => onPick(k)} title={o.summary}>
              <Method m={o.method} />
              <span className="mono ell">{o.path}</span>
              {mine.length > 1 ? <span className="ct-count" title={`${mine.length} cases`}>{mine.length}</span>
                : mine.some((c) => c.touched) && k !== selected && <span className="ct-dot" title="Unsaved changes" />}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const parseSafe = (text: string): unknown => { try { return text.trim() ? JSON.parse(text) : {} } catch { return {} } }

function Section({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <section className="ct-section">
      <h4>{title}</h4>
      {hint && <p className="muted small" style={{ margin: 0 }}>{hint}</p>}
      {children}
    </section>
  )
}

/** A body as a form built from the contract, with raw JSON one click away. */
function BodyEditor({ label, text, rows, problem, hint, onChange }: {
  label: string; text: string; rows: FieldRow[]; problem?: string; hint?: string; onChange: (text: string) => void
}) {
  const [raw, setRaw] = useState(false)
  const value = problem ? undefined : text.trim() ? JSON.parse(text) as unknown : null
  const formable = typeof value === 'object' && value !== null
  const asJson = raw || !formable
  return (
    <div className="stack" style={{ gap: 8, minWidth: 0 }}>
      <div className="row" style={{ gap: 8 }}>
        <span className="lbl">{label}</span>
        {hint && !asJson && <span className="faint small">{hint}</span>}
        <span className="sp" />
        <div className="seg" role="tablist" aria-label={`${label} editor`}>
          <button type="button" role="tab" aria-selected={!asJson} className={cx(!asJson && 'on')} style={{ height: 26, fontSize: 12 }} disabled={!formable} onClick={() => setRaw(false)}>Form</button>
          <button type="button" role="tab" aria-selected={asJson} className={cx(asJson && 'on')} style={{ height: 26, fontSize: 12 }} onClick={() => setRaw(true)}>JSON</button>
        </div>
      </div>
      {asJson ? (
        <>
          <textarea className={cx('input mono', problem && 'bad')} rows={10} spellCheck={false} aria-label={label} aria-invalid={Boolean(problem)}
            value={text} onChange={(e) => onChange(e.target.value)} />
          <span className="small" style={{ color: problem ? 'var(--danger)' : 'var(--faint)' }}>
            {problem ? `Invalid JSON: ${problem}` : text.trim() ? (formable ? '✓ Valid JSON' : '✓ Valid JSON (not an object, so no form)') : 'Empty means no body'}
          </span>
        </>
      ) : (
        <ValueForm value={value} rows={rows} onChange={(v) => onChange(pretty(v))} />
      )}
    </div>
  )
}
