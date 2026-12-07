import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Banner, Chip, Icon, InfoTip, Method, Select, cx } from '../../components/ui'
import { Picker } from '../../components/Picker'
import { ModalActions, closeModal, openModal, toast } from '../../components/overlay'
import { qk, queryClient, useAddAudit, useAllVars, useAudit, useBindings, useEnvs, useVars } from '../../data/queries'
import { repo, type TryInput } from '../../data/repository'
import { ApiError } from '../../data/http/client'
import { ENV_POLICY, envPolicy, resolveUrl, varsFor } from '../../domain/envs'
import { OUT, SCENARIOS, STATUS_TEXT, consoleErrorOf, outcomeOf, type ConsoleError } from '../../domain/outcomes'
import { STATUS, latestPub } from '../../domain/rules'
import { bodyOf, curlOf, hasBody, paramsOf, respOf, type Param } from '../../domain/samples'
import type { Binding } from '../../domain/types'
import { highlightJson } from '../../lib/html'
import { FieldsEditor, RowsEditor } from './BodyEditor'
import { ENCODING, accepts, encodeFields, encodingFor, fieldRows, fieldsFrom, fieldsToJson, fitsFields, preview } from './fields'
import { ExampleData } from './ExampleData'
import { MAX_UPLOAD, bodyInput, bodySpec, buildUrl, cookieHeader, cookieParams, extraHeaders, formRows, jsonText, paramValue, partRows, rawType, type Draft, type Hit, type Row } from './model'
import { useSession, type SidePanel } from './session'
import { Button, buttonClass } from '@martia_es/react'

interface Res { status: number; ms: number; size: number; body: unknown; method: string; url: string; hdr: string; curl: string; headers?: Record<string, string> }
export type Result = ({ err?: undefined } & Res) | { err: ConsoleError } | null
interface StreamLine { t: string; kind: 'start' | 'chunk' | 'end' | 'closed' | 'error'; ev?: string; sig?: boolean; /** real data from the service (not the mock's sample) */ raw?: boolean }
interface StreamState { lines: StreamLine[]; bytes: number; events: number; done: boolean; aborted?: boolean }

const Json = ({ json }: { json: unknown }) => <pre className="code" dangerouslySetInnerHTML={{ __html: highlightJson(json) }} />


/** Everything about sending one request. Against the service it goes through the real proxy (which audits and
 *  enforces the environment rules); with the in-memory mock it is simulated. */
export function useRun(h: Hit, env: Binding | undefined, url: string, curl: string, draft: Draft) {
  const session = useSession()
  const envs = useEnvs()
  const audit = useAddAudit()
  const [res, setRes] = useState<Result>(null)
  const [stream, setStream] = useState<StreamState | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const gen = useRef(0)
  const abort = useRef<AbortController>(undefined)
  const live = !!repo().tryOperation && !!repo().streamOperation

  useEffect(() => () => { clearTimeout(timer.current); gen.current++; abort.current?.abort() }, [])

  const rec = (outcome: keyof typeof OUT, status: number | null, ms: number) =>
    audit.mutate({ slug: h.a.slug, v: (latestPub(h.a) ?? h.a.versions[0]).v, env: env!.name, method: h.o.method, path: h.o.path, outcome, status, ms })

  /** Builds what the service needs from the draft; a string means the draft can't be sent. */
  const inputOf = (): TryInput | string => {
    if (!env) return 'Pick an environment first.'
    const { a, o, v } = h
    const ps = paramsOf(a, o)
    const pick = (loc: Param['loc']) => Object.fromEntries(ps.filter((p) => p.loc === loc).map((p) => [p.name, paramValue(draft.vals, p)] as const).filter(([, x]) => x !== ''))
    const sent = bodyInput(a, o, draft)
    if (typeof sent === 'string') return sent
    return {
      slug: a.slug, version: v.v, env: env.name, method: o.method, path: o.path, pathParams: pick('path'), query: pick('query'),
      headers: { ...extraHeaders(draft), ...pick('header'), ...sent.headers, ...(cookieHeader(cookieParams(a, o, draft.vals)) ? { Cookie: cookieHeader(cookieParams(a, o, draft.vals)) } : {}) }, ...(sent.body !== undefined && { body: sent.body }), ...(sent.form && { form: sent.form }), ...(sent.multipart && { multipart: sent.multipart }),
    }
  }

  const fail = (e: unknown) => {
    const err = e instanceof ApiError ? e : null
    setRes({ err: consoleErrorOf(err?.status ?? 0, err?.message ?? String(e), h.a, env!.name) })
  }

  const runLive = async (asStream: boolean) => {
    const input = inputOf()
    setRes(null); setStream(null); gen.current++
    if (typeof input === 'string') { setRes({ err: { code: 422, tone: 'warn', title: input, text: 'Nothing was sent.' } }); return }
    const my = gen.current, r = repo()
    const refreshAudit = () => void queryClient.invalidateQueries({ queryKey: qk.audit }) // the service already recorded it
    if (!asStream) {
      setBusy(true)
      try {
        const out = await r.tryOperation!(input)
        if (gen.current !== my) return
        let parsed: unknown = out.binary ? '(binary response)' : out.body
        if (!out.binary && out.body) try { parsed = JSON.parse(out.body) } catch { /* plain text */ }
        setRes({
          status: out.status, ms: out.ms, size: out.body.length, body: out.body || out.binary ? parsed : null, method: out.request.method, url: out.request.url,
          hdr: Object.entries(out.request.headers).map(([k, x]) => `${k}: ${x}`).join('\n'), curl, headers: out.headers,
        })
      } catch (e) { if (gen.current === my) fail(e) } finally { if (gen.current === my) setBusy(false); refreshAudit() }
      return
    }
    const ctl = new AbortController()
    abort.current = ctl
    const started = Date.now()
    const stamp = () => { const ms = Date.now() - started; return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(1).padStart(4, '0')}` }
    const add = (line: StreamLine, extra?: Partial<StreamState>) => setStream((s) => s && { ...s, ...extra, lines: [...s.lines, line] })
    setStream({ lines: [], bytes: 0, events: 0, done: false })
    try {
      await r.streamOperation!(input, (e) => {
        if (gen.current !== my) return
        if (e.kind === 'start') add({ t: stamp(), kind: 'start', ev: `${e.status} · ${e.contentType || 'unknown type'}`, raw: true })
        else if (e.kind === 'chunk') setStream((s) => s && { ...s, bytes: s.bytes + e.text.length, events: s.events + 1, lines: [...s.lines, { t: stamp(), kind: 'chunk', ev: e.text.replace(/\n+$/, ''), raw: true }] })
        else if (e.kind === 'end') add({ t: 'end', kind: 'end', ev: e.truncated ? 'stopped by a limit' : 'finished', raw: true }, { done: true })
        else add({ t: 'error', kind: 'error', ev: e.message, raw: true }, { done: true })
      }, ctl.signal)
      if (gen.current === my) setStream((s) => (s && !s.done ? { ...s, done: true } : s))
    } catch (e) { if (gen.current === my) { setStream(null); fail(e) } } finally { refreshAudit() }
  }

  const run = (asStream: boolean) => {
    if (!env) return
    if (live) { void runLive(asStream); return }
    const { a, o } = h
    const bad = outcomeOf(session.scenario, session.left, a, env)
    setRes(null); setStream(null); gen.current++
    if (bad) { setRes({ err: bad.err }); rec(bad.out, bad.err.code, Math.round(Math.random() * 8) + 1); return }
    session.spend()
    const r = respOf(a, o)
    if (asStream) {
      const my = gen.current
      const events = o.stream ? ['payment.authorised', 'payment.captured', 'webhook.delivered', 'payment.refunded'] : ['part 1 of 3', 'part 2 of 3', 'part 3 of 3']
      let i = 0
      setStream({ lines: [{ t: '00:00.0', kind: 'start' }], bytes: 0, events: 0, done: false })
      const tick = () => {
        if (gen.current !== my) return
        if (i >= events.length) {
          setStream((s) => s && { ...s, done: true, lines: [...s.lines, { t: 'end', kind: 'end' }] })
          rec('ok', 200, 700 * events.length)
          return
        }
        const ev = events[i], n = i++
        setStream((s) => s && { ...s, bytes: s.bytes + 64, events: s.events + 1, lines: [...s.lines, { t: `00:0${n + 1}.${n}`, kind: 'chunk', ev, sig: ev === 'webhook.delivered' }] })
        timer.current = setTimeout(tick, 700)
      }
      timer.current = setTimeout(tick, 350)
      return
    }
    setBusy(true)
    const my = gen.current
    timer.current = setTimeout(() => {
      if (gen.current !== my) return
      setBusy(false)
      const ms = 80 + Math.round(Math.random() * 220), txt = r.json ? JSON.stringify(r.json) : ''
      setRes({ status: r.ok, ms, size: txt.length, body: r.json, method: o.method, url, hdr: 'Authorization: ***\nAccept: application/json', curl })
      rec('ok', r.ok, ms)
    }, 350)
  }

  const send = (asStream: boolean) => {
    if (!env) return
    const pol = envPolicy(envs, env.name)
    const { o, a } = h
    if (!live && pol === 'readonly' && !['GET', 'HEAD'].includes(o.method)) { // live: the service enforces it and audits it
      setStream(null); setRes({ err: { code: 403, tone: 'warn', title: `${env.name} is read-only in the console.`, text: 'Only GET and HEAD can be sent to this environment. An administrator sets this rule on the Environments page.', link: ['See environment rules', `/environments?env=${env.name}`] } })
      rec('blocked', 403, 1)
      return
    }
    if (pol === 'confirm') {
      openModal(
        <>
          <h3 style={{ fontSize: 16 }}>Send to {env.name}?</h3>
          <p className="muted"><span className="mono">{o.method} {o.path}</span> will reach a real environment. {a.name} in {env.name} may change data.</p>
          <ModalActions>
            <Button variant="ghost" onClick={closeModal}>Cancel</Button>
            <Button  onClick={() => { closeModal(); run(asStream) }}>Send to {env.name}</Button>
          </ModalActions>
        </>,
      )
      return
    }
    run(asStream)
  }

  const stop = () => {
    if (!stream || stream.done) return
    clearTimeout(timer.current); gen.current++
    abort.current?.abort() // live: the service notices, closes the upstream and audits `aborted`
    setStream({ ...stream, done: true, aborted: true, lines: [...stream.lines, { t: 'closed', kind: 'closed' }] })
    if (live) void queryClient.invalidateQueries({ queryKey: qk.audit })
    else rec('aborted', 200, 1400)
  }
  return { res, stream, busy, send, stop }
}

export function RequestPane({ h, draft, setDraft, env }: { h: Hit; draft: Draft; setDraft: (d: Draft) => void; env: Binding | undefined }) {
  const { a, o } = h
  const ps = paramsOf(a, o)
  const body = bodyOf(a, o)
  const tabs: [string, string][] = [['params', 'Params'], ['headers', 'Headers'], ...(hasBody(o) ? [['body', 'Body'] as [string, string]] : []), ['auth', 'Auth']]
  const tab = tabs.some((t) => t[0] === draft.tab) ? draft.tab : hasBody(o) ? 'body' : 'params'
  const setVal = (k: string, v: string) => setDraft({ ...draft, vals: { ...draft.vals, [k]: v } })
  const field = (p: Param) => (
    <label className="f" key={p.loc + p.name}>
      <span className="row" style={{ justifyContent: 'flex-start', gap: 6 }}>{p.name} <span className="faint" style={{ fontWeight: 400 }}>{p.type}{p.req ? ' · required' : ''}</span><InfoTip text={p.desc || `No description is provided for ${p.name}.`} /></span>
      <input className="martia-input mono" value={paramValue(draft.vals, p)} onChange={(e) => { if (!p.req || e.target.value !== '') setVal(`${p.loc}:${p.name}`, e.target.value) }} autoComplete="off" />
    </label>
  )
  const by = (loc: string) => ps.filter((p) => p.loc === loc)

  let pane: React.ReactNode = null
  if (tab === 'params')
    pane = by('path').length || by('query').length || by('cookie').length ? (
      <div className="stack" style={{ gap: 18, maxWidth: 640 }}>
        {by('path').length > 0 && <div className="stack" style={{ gap: 12 }}><span className="faint small b">Path parameters</span>{by('path').map(field)}</div>}
        {by('query').length > 0 && <div className="stack" style={{ gap: 12 }}><span className="faint small b">Query parameters</span>{by('query').map(field)}</div>}
        {by('cookie').length > 0 && <div className="stack" style={{ gap: 12 }}><span className="faint small b">Cookie parameters</span>{by('cookie').map(field)}</div>}
      </div>
    ) : <p className="muted">This operation has no parameters.</p>
  if (tab === 'headers')
    pane = (
      <div className="stack" style={{ gap: 18, maxWidth: 640 }}>
        {by('header').length > 0 && <div className="stack" style={{ gap: 12 }}>{by('header').map(field)}</div>}
        <div className="card martia-card martia-card--flush">
          <div className="tr th" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><span>Header</span><span>Value</span></div>
          <div className="tr hov" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><span className="mono">Accept</span><span className="mono muted">application/json (automatic)</span></div>
          {hasBody(o) && <div className="tr hov" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><span className="mono">Content-Type</span><span className="mono muted">set from the body type (automatic)</span></div>}
          <div className="tr hov" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><span className="mono">{a.auth[0] === 'apiKey' ? 'X-Api-Key' : 'Authorization'}</span><span className="mono muted">added by Mason · value hidden</span></div>
        </div>
        <RowsEditor noun="header" nameHint="Header-Name" rows={draft.headers ?? []} onChange={(r) => setDraft({ ...draft, headers: r as Row[] })}
          hint={<>Extra headers sent with the request. Mason ignores <span className="mono">Host</span>, <span className="mono">Content-Length</span> and hop-by-hop headers, and its own auth wins.</>} />
      </div>
    )
  if (tab === 'body') {
    const bodyFields = o.doc?.body?.fields ?? []
    const requiredNames = bodyFields.filter((f) => f.required && !/[.\[\]]/.test(f.path)).map((f) => f.path)
    const descriptions = Object.fromEntries(bodyFields.map((f) => [f.path, f.description]))
    const setJsonBody = (text: string) => {
      if (requiredNames.length) {
        try {
          const parsed = JSON.parse(text)
          let prior: Record<string, unknown> = {}
          try { prior = JSON.parse(jsonText(a, o, draft)) } catch { prior = body?.json && typeof body.json === 'object' && !Array.isArray(body.json) ? body.json as Record<string, unknown> : {} }
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const name of requiredNames) {
              if (!Object.prototype.hasOwnProperty.call(parsed, name)) parsed[name] = prior[name] ?? ''
              else if (parsed[name] == null || parsed[name] === '') parsed[name] = prior[name] ?? ''
            }
            text = JSON.stringify(parsed, null, 2)
          }
        } catch { /* Let the user finish editing temporarily invalid JSON. */ }
      }
      setVal('body', text)
    }
    const fits = fitsFields(a, o)
    const fields = fieldRows(a, o, draft.fields)
    const encoded = draft.kind === 'fields' ? encodeFields(o, fields) : null
    const plan = draft.kind === 'fields' ? encodingFor(o, fields) : null
    const codeError = draft.codeError
    const toCode = () => {
      if (draft.kind !== 'fields') return
      if (!accepts(o).includes('json')) return setDraft({ ...draft, kind: accepts(o)[0] === 'form' ? 'form' : 'multipart', codeError: undefined })
      const json = fieldsToJson(fields)
      if (typeof json === 'string') return setDraft({ ...draft, codeError: json })
      setDraft({ ...draft, kind: 'json', codeError: undefined, vals: { ...draft.vals, body: JSON.stringify(json, null, 2) } })
    }
    const toFields = () => {
      if (draft.kind === 'fields') return
      if (draft.kind === 'json') {
        try {
          const parsed = JSON.parse(jsonText(a, o, draft))
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return setDraft({ ...draft, codeError: 'Only an object body can be edited as fields.' })
          return setDraft({ ...draft, kind: 'fields', codeError: undefined, fields: fieldsFrom(o, parsed) })
        } catch { return setDraft({ ...draft, codeError: 'Fix the JSON before going back to fields.' }) }
      }
      setDraft({ ...draft, kind: 'fields', codeError: undefined })
    }
    pane = (
      <div className="stack" style={{ gap: 12, maxWidth: 860 }}>
        <div className="row">
          {fits ? (
            <div className="seg martia-seg" role="group" aria-label="Body editor">
              <button className={cx('martia-seg__item', draft.kind === 'fields' && 'on')} aria-pressed={draft.kind === 'fields'} onClick={toFields}>Fields</button>
              <button className={cx('martia-seg__item', draft.kind !== 'fields' && 'on')} aria-pressed={draft.kind !== 'fields'} onClick={toCode}>Code</button>
            </div>
          ) : <span className="muted small">This operation takes {o.doc?.body?.mediaType ?? 'a raw body'}.</span>}
          <span className="sp" />
          {draft.kind === 'fields' && encoded && (typeof encoded === 'string'
            ? <span className="small bad-text">{encoded}</span>
            : <span className="small muted">Sent as <b>{ENCODING[encoded.enc].label}</b>{plan && 'note' in plan && plan.note ? ` · ${plan.note}` : ''}</span>)}
        </div>
        {draft.kind === 'fields' && (
          <>
            <FieldsEditor fields={fields} requiredNames={requiredNames} descriptions={descriptions} onChange={(f) => setDraft({ ...draft, fields: f })} />
            {encoded && typeof encoded !== 'string' && (
              <details className="fields__preview">
                <summary>Preview what is sent <span className="mono faint">{ENCODING[encoded.enc].mediaType}</span></summary>
                <pre className="code" style={{ maxHeight: 260 }}>{preview(encoded.enc, encoded.sent)}</pre>
              </details>
            )}
          </>
        )}
        {draft.kind !== 'fields' && fits && codeError && <span className="small bad-text">{codeError}</span>}
        {draft.kind === 'json' && <textarea className="martia-textarea mono" rows={9} value={jsonText(a, o, draft)} onChange={(e) => setJsonBody(e.target.value)} />}
        {draft.kind === 'form' && (
          <RowsEditor rows={formRows(a, o, draft)} requiredNames={requiredNames} descriptions={descriptions} onChange={(r) => setDraft({ ...draft, form: r as Row[] })}
            hint={<>Sent as <span className="mono">application/x-www-form-urlencoded</span>. Repeat a name to send several values.</>} />
        )}
        {draft.kind === 'multipart' && (
          <RowsEditor files rows={partRows(a, o, draft)} requiredNames={requiredNames} descriptions={descriptions} onChange={(r) => setDraft({ ...draft, parts: r })}
            hint={<>Files go in as parts, up to {MAX_UPLOAD / 1024} KB in total. Mason creates the multipart boundary.</>} />
        )}
        {draft.kind === 'raw' && (
          <div className="stack" style={{ gap: 8 }}>
            <input className="martia-input mono" style={{ maxWidth: 320 }} value={rawType(o, draft)} aria-label="Content-Type" onChange={(e) => setDraft({ ...draft, rawType: e.target.value })} />
            <textarea className="martia-textarea mono" rows={6} placeholder="Raw text" value={draft.raw ?? ''} onChange={(e) => setDraft({ ...draft, raw: e.target.value })} />
          </div>
        )}
        <span className="help">Use <span className="mono">{'{{KEY}}'}</span> in any value to fill it from the environment’s variables. Secret variables can’t be used here.</span>
      </div>
    )
  }
  if (tab === 'auth')
    pane = (
      <div className="stack" style={{ gap: 14, maxWidth: 640 }}>
        <p className="muted">Mason adds the credentials for you. You never see or type them.</p>
        <div className="card martia-card martia-card--flush">
          {a.auth.map((sc) => {
            const ref = env?.creds[sc]
            return (
              <div key={sc} className="tr hov" style={{ gridTemplateColumns: '110px minmax(0,1fr) auto' }}>
                <Chip>{sc}</Chip>
                <span className={cx('mono ell', !ref && 'muted')}>{ref ?? `No credential for ${env ? env.name : 'this API'}`}</span>
                <span className={cx('chip st', ref && 'st-ok')}>{ref ? 'Ready' : 'Optional'}</span>
              </div>
            )
          })}
        </div>
        <div><Link className={buttonClass({ variant: 'outline', size: 'sm' })} to={`/apis/${a.slug}/environments${env ? `?env=${env.name}` : ''}`}>Manage environments</Link></div>
      </div>
    )
  return (
    <>
      <div className="rtabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} className={cx('rtab', tab === k && 'on')} onClick={() => setDraft({ ...draft, tab: k })}>{l}</button>)}
      </div>
      <div style={{ paddingBottom: 24 }}>{pane}</div>
    </>
  )
}

function ResponsePane({ h, run, left, onHide }: { h: Hit; run: ReturnType<typeof useRun>; left: number; onHide: () => void }) {
  const { a, o } = h
  const { res, stream, busy } = run
  const session = useSession()
  const history = useAudit().filter((e) => e.slug === a.slug).slice(0, 8)
  const [tab, setTab] = useState('body')
  const tabs: [string, string][] = [['body', 'Response'], ['headers', 'Headers'], ['sent', 'Sent'], ['history', 'History']]
  const ok = res && !res.err ? res : null

  const status = busy ? <><span className="pulse" /><span className="muted small">Sending through Mason…</span></>
    : stream ? <>{stream.done ? <span className="chip st st-off">{stream.aborted ? 'Closed by you' : 'Finished'}</span> : <span className="chip st st-published">Live</span>}<span className="mono faint">{stream.bytes} B · {stream.events} events</span></>
    : ok ? <><span className={cx('chip st', ok.status < 400 ? 'st-ok' : 'st-bad')}>{ok.status} {STATUS_TEXT[ok.status] ?? ''}</span><span className="mono faint">{ok.ms} ms · {ok.size} B</span></>
    : res?.err ? <span className="chip st st-bad">{res.err.code}</span> : null

  let body: React.ReactNode = null
  if (tab === 'body') {
    if (busy) body = <p className="muted">Sending…</p>
    else if (stream)
      body = (
        <>
          <div className="row" style={{ marginBottom: 10 }}>{!stream.done && <Button variant="outline" size="sm" onClick={run.stop}>Stop</Button>}</div>
          <pre className="code" style={{ maxHeight: 340 }}>
            {stream.lines.map((l, i) => (
              <div key={i}>
                {l.kind === 'start' && <><span className="d">{l.t}</span>{'  '}<span className="k">start</span>{'   '}{l.raw ? l.ev : '200 · text/event-stream'}</>}
                {l.kind === 'chunk' && <><span className="d">{l.t}</span>{'  '}<span className="k">chunk</span>{'   '}<span className="s">{l.ev}</span>{!l.raw && <>{`  {"id":"b7c1…"`}{l.sig && <>, "signature": "<span className="mk">***</span>"</>}{'}'}</>}</>}
                {l.kind === 'end' && <><span className="d">end</span>{'     '}{l.raw ? l.ev : 'finished'}</>}
                {l.kind === 'error' && <><span className="d">error</span>{'   '}{l.ev}</>}
                {l.kind === 'closed' && <><span className="d">closed</span>{'  '}you closed the stream; Mason released the connection</>}
              </div>
            ))}
          </pre>
        </>
      )
    else if (res?.err)
      body = (
        <Banner kind={res.err.tone}>
          <div className="stack" style={{ gap: 4 }}>
            <b>{res.err.title}</b><span>{res.err.text}</span>
            {res.err.link && <Link className="b" to={res.err.link[1]} style={{ textDecoration: 'underline' }}>{res.err.link[0]}</Link>}
          </div>
        </Banner>
      )
    else if (ok) body = ok.body ? <Json json={ok.body} /> : <p className="muted">(empty body)</p>
    else body = <p className="muted" style={{ paddingTop: 8 }}>Press <b>Send</b> to call <span className="mono">{o.method} {o.path}</span> through Mason. Credentials are added for you and never shown.</p>
  }
  if (tab === 'headers')
    body = ok ? (
      <div className="card martia-card martia-card--flush">
        <div className="tr th" style={{ gridTemplateColumns: '200px minmax(0,1fr)' }}><span>Header</span><span>Value</span></div>
        {(ok.headers ? Object.entries(ok.headers) : [['content-type', 'application/json'], ['x-request-id', 'req_8f3a91c2'], ['cache-control', 'no-store'], ['x-ratelimit-remaining', String(left)]]).map(([k, x]) => (
          <div key={k} className="tr hov" style={{ gridTemplateColumns: '200px minmax(0,1fr)' }}><span className="mono">{k}</span><span className="mono muted">{x}</span></div>
        ))}
      </div>
    ) : <p className="muted">Send a request to see the response headers.</p>
  if (tab === 'sent')
    body = ok ? (
      <>
        <pre className="code"><span className="k">{ok.method}</span> {ok.url}{'\n'}<span className="d">{ok.hdr}</span></pre>
        <div className="row" style={{ marginTop: 10 }}>
          <Button variant="ghost" size="sm" onClick={() => { navigator.clipboard?.writeText(ok.curl).catch(() => {}); toast('Copied. The curl uses placeholders, not secrets.') }}>Copy as curl</Button>
          <span className="help">The curl uses placeholders, never the real value.</span>
        </div>
      </>
    ) : <p className="muted">Send a request to see exactly what Mason sent. Secrets are shown as <span className="mono">***</span>.</p>
  if (tab === 'history')
    body = history.length ? (
      <>
        <div className="card martia-card martia-card--flush">
          {history.map((e, i) => (
            <div key={i} className="tr hov" style={{ gridTemplateColumns: '80px 130px minmax(0,1fr) 60px 70px' }}>
              <span className="mono">{e.t}</span><span className={cx('chip st', OUT[e.outcome][1])}>{OUT[e.outcome][0]}</span>
              <span className="row" style={{ gap: 8, minWidth: 0 }}><Method m={e.method} /><span className="mono ell">{e.path}</span></span>
              <span className="mono">{e.env}</span><span className="mono">{e.status ?? '—'}</span>
            </div>
          ))}
        </div>
        <p className="help" style={{ marginTop: 8 }}>Full history in <Link to="/audit" style={{ textDecoration: 'underline' }}>Audit</Link>.</p>
      </>
    ) : <p className="muted">No requests yet for this API.</p>

  return (
    <>
      <div className="rhead">
        {tabs.map(([k, l]) => <button key={k} className={cx('rtab', tab === k && 'on')} onClick={() => setTab(k)}>{l}</button>)}
        <span className="row" style={{ gap: 10, marginBottom: 6 }}>{status}</span><span className="sp" />
        {!repo().tryOperation && <label className="row small muted" style={{ gap: 8, marginBottom: 6 }}>Mock only
          <Select className="input" style={{ width: 210, height: 30 }} aria-label="Simulate an outcome" value={session.scenario} onChange={(e) => session.set({ scenario: e.target.value })}>
            {SCENARIOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </label>}
        <Button variant="ghost" size="sm" style={{ marginBottom: 6 }} onClick={onHide} aria-label="Hide response">Hide ✕</Button>
      </div>
      <div style={{ paddingTop: 16 }}>{body}</div>
    </>
  )
}

export default function Workbench({ h, single, side, onSide, draft, setDraft }: {
  h: Hit; single: boolean; side: SidePanel; onSide: (s: SidePanel) => void; draft: Draft; setDraft: (d: Draft) => void
}) {
  const { a, o, v } = h
  const session = useSession()
  const envs = useEnvs()
  const bindings = useBindings(a.slug)
  const shared = useAllVars()['*'] ?? []
  const own = useVars(a.slug)
  const env = bindings.find((b) => b.name === session.envByApi[a.slug]) ?? bindings[0]
  const base = env ? resolveUrl(env.url, env.name, varsFor(shared, own)) : '{BASE_URL}'
  const url = useMemo(() => buildUrl(base, a, o, draft.vals), [base, a, o, draft.vals])
  const run = useRun(h, env, url, curlOf(a, o, base, bodySpec(a, o, draft)), draft)
  const [hideResp, setHideResp] = useState(false)
  useEffect(() => { if (run.busy) setHideResp(false) }, [run.busy])
  const retired = a.status === 'retired'
  const pol = env ? envPolicy(envs, env.name) : 'open'

  const notice = retired ? <Banner kind="bad"><b>This API is retired.</b> It can’t be tested.</Banner>
    : a.status === 'deprecated' ? <Banner kind="warn"><b>This API is deprecated.</b> Plan your migration.</Banner>
    : v.status !== 'published' ? <Banner>Version <b>{v.v}</b> is {STATUS[v.status].label.toLowerCase()}, so it isn’t in the global endpoint search.</Banner> : null

  return (
    <section className="ep-main">
      <div className="ep-req">
        <div className="stack" style={{ gap: 16 }}>
          {!single && (
            <div className="row small" style={{ gap: 8 }}>
              <Link className="b" to={`/apis/${a.slug}`}>{a.name}</Link><span className={cx('chip st', STATUS[a.status].cls)}>{STATUS[a.status].label}</span><span className="mono faint">{v.v}</span>
            </div>
          )}
          <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
            <h2 className="ell" style={{ minWidth: 0 }} title={o.summary}>{o.summary || <span className="faint">No summary in the contract</span>}</h2>
            {o.stream && <Chip>stream</Chip>}
            <span className="sp" />
            <Button size="sm" variant={side === 'docs' ? 'soft' : 'ghost'} style={{ flex: 'none', padding: '6px 8px' }} aria-label="Documentation" title="Documentation" aria-pressed={side === 'docs'} onClick={() => onSide(side === 'docs' ? null : 'docs')}>{Icon.book()}</Button>
          </div>
          {notice}
          <div className="urlbar">
            <Method m={o.method} big />
            {bindings.length ? (
              <Picker label="Environment" value={env?.name ?? ''} placeholder="Choose environment" options={bindings.map((b) => ({ value: b.name, label: b.name, dot: true }))} onChange={(name) => session.pickEnv(a.slug, name)} footer={<Link key="manage" className="env-menu-manage" to="/environments"><span>＋</span> Manage environments</Link>} />
            ) : <Button variant="outline" style={{ height: 40, flex: 'none' }} onClick={() => onSide('env')}>+ Create environment</Button>}
            <div className="urlbox" title={url}><span className="ell">{url}</span></div>
            <Button  style={{ height: 40 }} disabled={!env || retired} onClick={() => run.send(false)}>Send</Button>
            <Button variant="outline" style={{ height: 40 }} disabled={!env || retired} onClick={() => run.send(true)}>Stream</Button>
          </div>
          <div className="row small muted">
            {!repo().tryOperation && <span>{session.left} of 30 requests left this minute</span>}
            {env && pol !== 'open' && <span className="chip c-sand">{env.name}: {ENV_POLICY[pol].label.toLowerCase()}</span>}
          </div>
          <ExampleData h={h} env={env} draft={draft} setDraft={setDraft} />
        </div>
        <RequestPane h={h} draft={draft} setDraft={setDraft} env={env} />
      </div>
      {!hideResp && (run.busy || run.res || run.stream) && <div className="ep-resp"><ResponsePane h={h} run={run} left={session.left} onHide={() => setHideResp(true)} /></div>}
    </section>
  )
}
