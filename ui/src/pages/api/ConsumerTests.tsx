import { useMemo, useState, type ReactNode } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { Banner, Card, Chip, Icon, Method, Select, cx } from '../../components/ui'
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
import { Button } from '@martia_es/react'

const SAMPLE_SIZE = 20
const HAS_BODY = new Set(['POST', 'PUT', 'PATCH'])
const opKey = (op: Pick<Operation, 'method' | 'path'>) => `${op.method} ${op.path}`
const pretty = (v: unknown) => JSON.stringify(v ?? null, null, 2)
const pathParamNames = (path: string) => [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])
const exampleText = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v))
const asMethod = (m: string) => m as Operation['method']

/** The page is either the list of tests or the editor of a new one, never both. */
type View = { kind: 'list' } | { kind: 'new'; seed?: { key: string; draft: Draft } }

export default function ConsumerTests() {
  const api = useOutletContext<Api>()
  const [view, setView] = useState<View>({ kind: 'list' })
  if (!canManageConsumerTests()) {
    return <Card title="Consumer tests"><div className="b"><Banner>Consumer tests need the catalog service. Run <span className="mono">make dev</span> instead of the mock.</Banner></div></Card>
  }
  if (!api.ops.length) {
    return <Card title="Consumer tests"><div className="empty martia-empty"><h3>Nothing to test yet</h3><p className="muted">This API has no operations in its contract.</p></div></Card>
  }
  const back = () => setView({ kind: 'list' })
  if (view.kind === 'new') return <Editor api={api} seed={view.seed} onClose={back} />
  return (
    <CaseList
      api={api}
      onNew={() => setView({ kind: 'new' })}
      onDuplicate={(test) => {
        const op = api.ops.find((o) => o.method === test.method && o.path === test.path)
        if (op) setView({ kind: 'new', seed: { key: opKey(op), draft: draftFromTest(op, test) } })
      }}
    />
  )
}

// ── Saved tests ────────────────────────────────────────────────────────────

type Filter = 'pending' | 'approved' | 'all'

function CaseList({ api, onNew, onDuplicate }: { api: Api; onNew: () => void; onDuplicate: (t: ConsumerTestCase) => void }) {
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
      count={all.length || undefined}
      action={all.length > 0 && (
        <Button size="sm" onClick={onNew}><Icon.plus /> New test</Button>
      )}
    >
      {tests.isPending ? <Row muted>Loading tests…</Row>
        : tests.isError ? <div className="b"><Banner kind="bad">Could not load the tests: {tests.error.message}</Banner></div>
        : !all.length ? (
          <div className="ct-empty">
            <h3>No consumer tests yet</h3>
            <p className="muted">
              Write down the requests your app makes and the response it relies on. Once the API team approves them,
              CI replays up to {SAMPLE_SIZE} before each release, and a failure blocks it.
            </p>
            <Button  onClick={onNew}><Icon.plus /> New test</Button>
          </div>
        )
        : <>
          <div className="b row wrap" style={{ gap: 12 }}>
            <div className="seg martia-seg" role="tablist" aria-label="Filter tests">
              {([['all', 'All', all.length], ['pending', 'To review', pending.length], ['approved', 'Approved', approved.length]] as const).map(([k, label, n]) => (
                <button key={k} role="tab" aria-selected={filter === k} className={cx('martia-seg__item', filter === k && 'on')} style={{ height: 30 }} onClick={() => setFilter(k)}>
                  {label} <span className="faint">{n}</span>
                </button>
              ))}
            </div>
            <span className="faint small">
              Approved tests run in CI before each release{approved.length > SAMPLE_SIZE && ` (${SAMPLE_SIZE} of ${approved.length} per release)`}.
            </span>
          </div>
          {isOwner && pending.length > 0 && filter !== 'pending' && (
            <div className="b" style={{ paddingTop: 0 }}>
              <Banner kind="warn">
                <div className="row wrap" style={{ gap: 10 }}>
                  <span><b>{pending.length} {pending.length === 1 ? 'test needs' : 'tests need'} your review.</b> Only approved tests run in CI.</span>
                  <Button variant="outline" size="sm" onClick={() => setFilter('pending')}>Review</Button>
                </div>
              </Banner>
            </div>
          )}
          {!shown.length ? <Row muted>{filter === 'pending' ? 'Nothing to review.' : 'No approved tests yet.'}</Row> : <>
            {isOwner && (
              <div className={cx('ct-bulkbar', selected.length > 0 && 'on')}>
                <label className="row" style={{ gap: 8 }}>
                  <input className="martia-check" type="checkbox" aria-label="Select all shown tests" checked={allPicked} ref={(el) => { if (el) el.indeterminate = selected.length > 0 && !allPicked }}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map((t) => t.id)))} />
                  <span className="small">{selected.length ? `${selected.length} selected` : 'Select tests to approve or delete them together'}</span>
                </label>
                {selected.length > 0 && (
                  <>
                    <span className="sp" />
                    <Button size="sm" disabled={bulkBusy || !selected.some((t) => !t.approved)} onClick={() => runBulk('approve')}>
                      Approve {selected.filter((t) => !t.approved).length || ''}
                    </Button>
                    <Button variant="outline" size="sm" disabled={bulkBusy} onClick={() => runBulk('remove')}>Delete {selected.length}</Button>
                    <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
                  </>
                )}
              </div>
            )}
            {shown.map((test) => {
              const op = api.ops.find((o) => o.method === test.method && o.path === test.path)
              return (
                <CaseRow
                  key={test.id}
                  selected={isOwner ? picked.has(test.id) : undefined}
                  onSelect={() => toggle(test.id)}
                  test={test}
                  op={op}
                  canApprove={isOwner && !test.approved}
                  canDelete={isOwner || test.submitted_by === currentUser.subject}
                  busy={(approve.isPending && approve.variables === test.id) || (remove.isPending && remove.variables === test.id)}
                  onApprove={() => approve.mutate(test.id)}
                  onDelete={() => remove.mutate(test.id)}
                  onDuplicate={op ? () => onDuplicate(test) : undefined}
                />
              )
            })}
          </>}
        </>}
    </Card>
  )
}

const Row = ({ children, muted }: { children: ReactNode; muted?: boolean }) => (
  <div className={cx('pad', muted && 'muted')} style={{ borderTop: '1px solid var(--line)', padding: '16px 22px' }}>{children}</div>
)

function CaseRow({ test, op, canApprove, canDelete, busy, onApprove, onDelete, onDuplicate, selected, onSelect }: {
  selected?: boolean; onSelect: () => void; onDuplicate?: () => void
  test: ConsumerTestCase; op?: Operation; canApprove: boolean; canDelete: boolean; busy: boolean; onApprove: () => void; onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const { path_params, query, body } = test.request
  return (
    <div style={{ borderTop: '1px solid var(--line)' }}>
      <div className="tr" style={{ gridTemplateColumns: `${selected === undefined ? '' : 'auto '}minmax(0,1fr) auto auto`, borderTop: 0, padding: '8px 22px' }}>
        {selected !== undefined && <input className="martia-check" type="checkbox" aria-label={`Select ${test.method} ${test.path}`} checked={selected} onChange={onSelect} />}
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
              <Button variant="outline" size="sm" disabled={busy} onClick={onDelete}>Delete</Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>Cancel</Button>
            </>
          ) : (
            <>
              {canApprove && <Button size="sm" disabled={busy} onClick={onApprove}>Approve</Button>}
              {onDuplicate && <Button variant="ghost" size="sm" title="A new test starting from this one" onClick={onDuplicate}>Duplicate</Button>}
              {canDelete && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(true)}>Delete</Button>}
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

// ── Drafts ─────────────────────────────────────────────────────────────────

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

/** A saved test back as a draft, to start a new one from it. */
function draftFromTest(op: Operation, t: ConsumerTestCase): Draft {
  const base = draftFor(op)
  const query = Object.fromEntries(Object.entries(t.request.query).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]))
  return {
    pathParams: { ...base.pathParams, ...t.request.path_params },
    query: { ...Object.fromEntries(Object.keys(base.query).map((k) => [k, ''])), ...query },
    body: HAS_BODY.has(op.method) ? pretty(t.request.body) : '',
    status: String(t.expected_status),
    expected: pretty(t.expected_body),
  }
}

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

// ── New test: pick an endpoint, fill the request, say what comes back ───────

function Editor({ api, seed, onClose }: { api: Api; seed?: { key: string; draft: Draft }; onClose: () => void }) {
  const submit = useSubmitConsumerTest(api.slug)
  const bindings = useBindings(api.slug)
  const [key, setKey] = useState(seed?.key ?? opKey(api.ops[0]))
  // One draft per endpoint: looking at another endpoint and coming back keeps what was typed.
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => (seed ? { [seed.key]: structuredClone(seed.draft) } : {}))
  // Bumped to remount the body forms when the draft is replaced from outside them.
  const [rev, setRev] = useState(0)
  const op = api.ops.find((o) => opKey(o) === key) ?? api.ops[0]
  const draft = drafts[key] ?? draftFor(op)
  const set = (patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [key]: { ...(all[key] ?? draftFor(op)), ...patch } }))

  const problems = problemsOf(op, draft)
  const blocking = Object.values(problems).find(Boolean)
  const hasBody = HAS_BODY.has(op.method)
  const params = pathParamNames(op.path)
  const docQuery = (op.doc?.params ?? []).filter((p) => p.loc === 'query')
  const statuses = (op.doc?.responses ?? []).filter((r) => /^\d{3}$/.test(r.status))

  const [env, setEnv] = useState(bindings[0]?.name ?? '')
  const [capture, setCapture] = useState<{ busy?: boolean; note?: string; bad?: boolean }>({})
  const version = (latestPub(api) ?? api.versions[0])?.v
  const pick = (k: string) => { setKey(k); setCapture({}) }

  const captureResponse = async () => {
    if (problems.path || problems.body || !version) return
    setCapture({ busy: true })
    try {
      const input = toInput(op, draft)
      const out = await repo().tryOperation!({
        slug: api.slug, version, env, method: op.method, path: op.path, pathParams: input.path_params,
        query: input.query as Record<string, string>, headers: {}, ...(hasBody ? { body: input.body } : {}),
      })
      let body: unknown = out.body
      try { body = out.body ? JSON.parse(out.body) : null } catch { /* plain text stays a string */ }
      set({ status: String(out.status), expected: pretty(body) })
      setRev((r) => r + 1)
      setCapture({ note: `Filled from ${env}: HTTP ${out.status} in ${out.ms} ms. Keep only the fields your app reads.` })
    } catch (e) {
      setCapture({ note: `Could not reach ${env}: ${e instanceof Error ? e.message : String(e)}`, bad: true })
    }
  }

  /** `another`: keep the values on screen to write the next case of the same endpoint (e.g. an unknown id → 404). */
  const save = (another: boolean) => {
    if (blocking) return
    submit.mutate(toInput(op, draft), {
      onSuccess: () => {
        if (another) { setCapture({ note: 'Saved. Change what differs for the next case.' }); return }
        onClose()
      },
    })
  }

  return (
    <Card
      title={(
        <span className="row" style={{ gap: 10 }}>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Back to tests">←</Button>
          New consumer test
        </span>
      )}
    >
      <div className="ct-form">
        <div className="f">
          <span>Endpoint</span>
          <EndpointPicker ops={api.ops} value={key} onChange={pick} />
          <span className="mono small muted" aria-label="Request preview" style={{ overflowWrap: 'anywhere' }}>
            {op.method} {fillPath(op.path, draft.pathParams)}
            {Object.entries(draft.query).filter(([, v]) => v.trim()).map(([k, v], i) => <span key={k}>{i ? '&' : '?'}{k}={v}</span>)}
          </span>
        </div>

        <div className="ct-io">
          <Section title="Request" hint={hasBody || params.length || docQuery.length ? undefined : 'This endpoint takes no input.'}>
            {(params.length > 0 || docQuery.length > 0) && (
              <div className="ct-params">
                {params.map((name) => (
                  <label key={`p-${name}`} className="f">
                    <span>{name} <span className="faint">path</span></span>
                    <input className={cx('martia-input mono', !draft.pathParams[name]?.trim() && 'bad')} value={draft.pathParams[name] ?? ''}
                      onChange={(e) => set({ pathParams: { ...draft.pathParams, [name]: e.target.value } })} />
                  </label>
                ))}
                {docQuery.map((p) => (
                  <label key={`q-${p.name}`} className="f" title={p.desc}>
                    <span>{p.name} <span className="faint">query{p.req ? '' : ' · optional'}</span></span>
                    <input className="martia-input mono" placeholder={p.type} value={draft.query[p.name] ?? ''} onChange={(e) => set({ query: { ...draft.query, [p.name]: e.target.value } })} />
                  </label>
                ))}
              </div>
            )}
            {hasBody && (
              <BodyEditor key={`${key}-${rev}-req`} label="Request body" text={draft.body} rows={op.doc?.body?.fields ?? []} problem={problems.body} onChange={(body) => set({ body })} />
            )}
          </Section>

          <Section title="Expected response">
            <label className="f">
              <span>Status</span>
              {statuses.length ? (
                <Select aria-label="Expected status" value={draft.status}
                  onChange={(e) => {
                    const r = statuses.find((x) => x.status === e.target.value)
                    set({ status: e.target.value, expected: pretty(r?.example ?? {}) }); setRev((n) => n + 1)
                  }}>
                  {statuses.map((r) => <option key={r.status} value={r.status}>{`${r.status} · ${r.description || 'No description'}`}</option>)}
                </Select>
              ) : (
                <input className={cx('martia-input mono', problems.status && 'bad')} aria-label="Expected status" inputMode="numeric" value={draft.status}
                  onChange={(e) => set({ status: e.target.value })} style={{ width: 100 }} />
              )}
            </label>
            <BodyEditor key={`${key}-${rev}-res`} label="Response body" text={draft.expected} rows={statuses.find((r) => r.status === draft.status)?.fields ?? []}
              problem={problems.expected} onChange={(expected) => set({ expected })}
              hint="Delete the fields your app doesn't read." />
            {repo().tryOperation && (bindings.length ? (
              <div className="row wrap" style={{ gap: 6 }}>
                <Button variant="outline" size="sm" disabled={!env || capture.busy || Boolean(problems.path || problems.body)} onClick={captureResponse}
                  title="Sends the request and uses the real response as the expected one">
                  {capture.busy ? 'Sending…' : 'Fill from a real call'}
                </Button>
                {bindings.length > 1 ? (
                  <select className="martia-select" aria-label="Environment" value={env} onChange={(e) => setEnv(e.target.value)} style={{ height: 30, width: 'auto' }}>
                    {bindings.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
                  </select>
                ) : <span className="faint small">on {env}</span>}
              </div>
            ) : <span className="faint small">Connect an environment to fill the response from a real call.</span>)}
            {capture.note && <p className="small" style={{ margin: 0, color: capture.bad ? 'var(--danger)' : 'var(--muted)' }}>{capture.note}</p>}
          </Section>
        </div>
      </div>

      <div className="ct-foot">
        {blocking && <span className="small" style={{ color: 'var(--danger)' }}>{blocking}</span>}
        <span className="sp" />
        <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        <Button variant="outline" size="sm" disabled={Boolean(blocking) || submit.isPending} onClick={() => save(true)} title="Save it and keep these values to write another case">
          Save & add another
        </Button>
        <Button size="sm" disabled={Boolean(blocking) || submit.isPending} onClick={() => save(false)}>
          {submit.isPending ? 'Saving…' : 'Save for review'}
        </Button>
      </div>
    </Card>
  )
}

/** A button showing the chosen endpoint; opens a filterable list. */
function EndpointPicker({ ops, value, onChange }: { ops: Operation[]; value: string; onChange: (key: string) => void }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const shown = useMemo(() => ops.filter((o) => !q || `${opKey(o)} ${o.summary}`.toLowerCase().includes(q)), [ops, q])
  const current = ops.find((o) => opKey(o) === value) ?? ops[0]
  const choose = (k: string) => { onChange(k); setOpen(false); setSearch('') }
  return (
    <div className="ct-picker">
      <button type="button" className="ct-picker-btn" aria-label="Endpoint" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Method m={current.method} />
        <span className="mono ell">{current.path}</span>
        {current.summary && <span className="muted small ell">{current.summary}</span>}
        <span className="sp" />
        <Icon.chevron />
      </button>
      {open && (
        <>
          <div className="ct-picker-scrim" onClick={() => setOpen(false)} />
          <div className="ct-picker-pop">
            <input className="martia-input" autoFocus placeholder="Filter endpoints" aria-label="Filter endpoints" value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); if (e.key === 'Enter' && shown[0]) choose(opKey(shown[0])) }} />
            <div role="listbox" aria-label="Endpoints">
              {!shown.length && <div className="muted small" style={{ padding: 12 }}>No endpoint matches.</div>}
              {shown.map((o) => {
                const k = opKey(o)
                return (
                  <button key={k} type="button" role="option" aria-selected={k === value} className={cx('ct-op', k === value && 'on')} onClick={() => choose(k)}>
                    <Method m={o.method} />
                    <span className="mono ell">{o.path}</span>
                    {o.summary && <span className="muted small ell" style={{ marginLeft: 'auto' }}>{o.summary}</span>}
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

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
        {hint && <span className="faint small">{hint}</span>}
        <span className="sp" />
        <div className="seg martia-seg" role="tablist" aria-label={`${label} editor`}>
          <button type="button" role="tab" aria-selected={!asJson} className={cx('martia-seg__item', !asJson && 'on')} style={{ height: 26, fontSize: 12 }} disabled={!formable} onClick={() => setRaw(false)}>Form</button>
          <button type="button" role="tab" aria-selected={asJson} className={cx('martia-seg__item', asJson && 'on')} style={{ height: 26, fontSize: 12 }} onClick={() => setRaw(true)}>JSON</button>
        </div>
      </div>
      {asJson ? (
        <>
          <textarea className={cx('martia-textarea mono ct-json', problem && 'bad')} rows={Math.min(22, Math.max(6, text.split('\n').length + 1))} spellCheck={false} aria-label={label} aria-invalid={Boolean(problem)}
            value={text} onChange={(e) => onChange(e.target.value)} />
          <span className="small" style={{ color: problem ? 'var(--danger)' : 'var(--faint)' }}>
            {problem ? `Invalid JSON: ${problem}` : text.trim() ? '' : 'Empty means no body'}
          </span>
        </>
      ) : (
        <ValueForm value={value} rows={rows} onChange={(v) => onChange(pretty(v))} />
      )}
    </div>
  )
}
