import { Chip, Method, cx } from '../../components/ui'
import { useAllVars, useBindings, useVars } from '../../data/queries'
import { DEPT } from '../../data/seed'
import { resolveUrl, varsFor } from '../../domain/envs'
import { bodyOf, codeSample, descOf, paramsOf, respOf, type Lang } from '../../domain/samples'
import { highlightJson } from '../../lib/html'
import EnvManager from '../environments/EnvManager'
import { buildUrl, type Draft, type Hit } from './model'
import { useSession } from './session'

const Json = ({ json, style }: { json: unknown; style?: React.CSSProperties }) => <pre className="code" style={style} dangerouslySetInnerHTML={{ __html: highlightJson(json) }} />
const Mono = ({ children }: { children: React.ReactNode }) => <span className="mono">{children}</span>
const reason = (c: number) => (c === 201 ? 'Created' : c === 204 ? 'No content' : 'OK')

export function DocsPanel({ h, draft, setDraft, onClose }: { h: Hit; draft: Draft; setDraft: (d: Draft) => void; onClose: () => void }) {
  const { a, o, v } = h
  const { lang, set, envByApi } = useSession()
  const bindings = useBindings(a.slug)
  const shared = useAllVars()['*'] ?? []
  const own = useVars(a.slug)
  const env = bindings.find((b) => b.name === envByApi[a.slug]) ?? bindings[0]
  const base = env ? resolveUrl(env.url, env.name, varsFor(shared, own)) : '{BASE_URL}'
  const ps = paramsOf(a, o), b = bodyOf(a, o), r = respOf(a, o), d = descOf(a, o)
  const bearer = a.auth[0] !== 'apiKey'
  const path = ps.filter((p) => p.loc === 'path')
  const idem = ps.find((p) => p.name === 'Idempotency-Key')
  const bodyForCode = (() => {
    if (!b) return null
    if (draft.kind === 'json' && draft.vals.body) { try { return JSON.parse(draft.vals.body) } catch { return b.json } }
    return b.json
  })()
  const langs: [Lang, string][] = [['curl', 'curl'], ['js', 'JavaScript'], ['py', 'Python']]

  const steps = [
    <><b>Authenticate.</b> This API uses <Mono>{a.auth.join(' or ')}</Mono>. In the playground Mason adds it for you; in your code send {bearer ? <Mono>Authorization: Bearer $ACCESS_TOKEN</Mono> : <Mono>X-Api-Key: $API_KEY</Mono>}.</>,
    <><b>Call the URL.</b> <Mono>{o.method} {base}{o.path}</Mono>{path.length ? <>. Replace {path.map((p, i) => <span key={p.name}>{i > 0 && ', '}<Mono>{`{${p.name}}`}</Mono></span>)} with the real identifier.</> : '.'}</>,
    ...(b ? [<><b>Send the body</b> as <Mono>application/json</Mono>{idem && <> and add an <Mono>Idempotency-Key</Mono> header so a retry never repeats the action</>}.</>] : []),
    <><b>Read the response.</b> {o.stream ? <>A <Mono>200</Mono> keeps the connection open and sends events until you close it.</> : <>A <Mono>{r.ok}</Mono> means it worked{r.json ? ' and the body describes the result' : ''}.</>}{path.length > 0 && <> A <Mono>404</Mono> means the identifier does not exist.</>}{b && <> A <Mono>422</Mono> means the body is invalid.</>}</>,
  ]

  return (
    <>
      <div className="dx-h">
        <Method m={o.method} /><span className="mono ell grow" title={o.path}>{o.path}</span>
        <button className="btn ghost sm" aria-label="Close documentation" onClick={onClose}>Close ✕</button>
      </div>
      <div className="dx">
        <div>
          <h5>What it does</h5>
          {d ? (<><p>{d.text}</p><div className="src">{d.from === 'contract' ? 'From the API contract.' : 'Generated from the HTTP method and the path: the contract has no description.'}</div></>)
            : (<><p className="muted">The contract has no description for this operation.</p><div className="src">Ask the owning team ({DEPT[a.owner] ?? a.owner}) to add one.</div></>)}
        </div>
        <div><h5>How to use it</h5><ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
        {ps.length > 0 && (
          <div><h5>Parameters</h5>
            {ps.map((p) => <div key={p.loc + p.name} className="dx-tr"><span className="n">{p.name}</span><span><span>{p.desc}</span><div className="t">{p.loc} · {p.type} · {p.req ? 'required' : 'optional'}</div></span></div>)}
          </div>
        )}
        {b && (
          <div><h5>Request body</h5><Json json={b.json} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn sec sm" onClick={() => setDraft({ ...draft, kind: 'json', tab: 'body', vals: { ...draft.vals, body: JSON.stringify(b.json, null, 2) } })}>Use this example in the playground</button>
            </div>
            <div className="src">{b.from === 'contract' ? 'Example from the contract.' : 'Example generated from the schema.'}</div>
          </div>
        )}
        <div><h5>Responses</h5>
          <div className="stack" style={{ gap: 12 }}>
            <div>
              <div className="row"><Chip>{r.ok}</Chip><span>{reason(r.ok)}</span></div>
              {r.json != null && <><Json json={r.json} style={{ marginTop: 8 }} /><div className="src">Example generated from the schema.</div></>}
            </div>
            {path.length > 0 && <div className="row"><Chip>404</Chip><span>Not found</span></div>}
            {b && <div className="row"><Chip>422</Chip><span>Invalid data</span></div>}
          </div>
        </div>
        <div><h5>Code</h5>
          <div className="lang" role="tablist">{langs.map(([k, l]) => <button key={k} className={cx(lang === k && 'on')} onClick={() => set({ lang: k })}>{l}</button>)}</div>
          <pre className="code">{codeSample(lang, a, o, buildUrl(base, a, o, draft.vals), base, bodyForCode)}</pre>
          <div className="src">Uses the values in the playground. Secrets are placeholders.</div>
        </div>
        <div className="src" style={{ marginTop: -8 }}>Generated from version {v.v} of the contract.</div>
      </div>
    </>
  )
}

export function EnvPanel({ h, sel, onSel, onClose }: { h: Hit; sel: string; onSel: (n: string) => void; onClose: () => void }) {
  return (
    <>
      <div className="dx-h"><b>Environments</b><span className="faint ell">{h.a.name}</span><span className="sp" /><button className="btn ghost sm" onClick={onClose}>Close</button></div>
      <div className="dx"><EnvManager api={h.a} sel={sel} onSel={onSel} compact /></div>
    </>
  )
}
