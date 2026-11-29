import { exampleFor, pathParams, type Draft, type Endpoint, type Field } from '../../domain/builder'

const ty = (f: Field) => (f.type === 'ref' ? f.ref ?? '?' : f.type) + (f.list ? '[]' : '')
const json = (v: unknown, list?: boolean) => JSON.stringify(list ? [v] : v, null, 2)

function Schema({ draft, name, seen = [] }: { draft: Draft; name: string; seen?: string[] }) {
  const m = draft.models.find((x) => x.name === name)
  if (!m) return null
  return (
    <div className="sw-schema">
      <div className="mono sw-model">{name} <span className="faint">{'{'}</span></div>
      {m.fields.filter((f) => f.name).map((f, i) => (
        <div key={i}>
          <div className="sw-field"><span className="mono">{f.name}{f.required && <span className="sw-req">*</span>}</span><span className="mono faint">{ty(f)}</span></div>
          {f.type === 'ref' && f.ref && !seen.includes(f.ref) && <div className="sw-nest"><Schema draft={draft} name={f.ref} seen={[...seen, name]} /></div>}
        </div>
      ))}
    </div>
  )
}

function Body({ draft, model, list }: { draft: Draft; model: string; list?: boolean }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <pre className="sw-code">{json(exampleFor(draft, model), list)}</pre>
      <details className="sw-more"><summary>Schema</summary><Schema draft={draft} name={model} /></details>
    </div>
  )
}

function Op({ draft, e }: { draft: Draft; e: Endpoint }) {
  const params = [
    ...pathParams(e.path).map((n) => ({ name: n, in: 'path', type: e.params.find((p) => p.in === 'path' && p.name === n)?.type ?? 'string', required: true })),
    ...e.params.filter((p) => p.name && p.in !== 'path'),
  ]
  return (
    <details className={`sw-op sw-${e.method}`}>
      <summary><span className="sw-badge">{e.method}</span><span className="sw-path mono">{e.path}</span><span className="sw-sum">{e.summary}</span></summary>
      <div className="sw-body">
        <div className="sw-h">Parameters</div>
        {params.length ? (
          <div className="sw-table">
            <div className="sw-tr sw-th"><span>Name</span><span>Description</span></div>
            {params.map((p, i) => <div key={i} className="sw-tr"><span className="mono"><b>{p.name}</b>{p.required && <span className="sw-req"> * required</span>}<br /><span className="faint">{p.type}</span></span><span className="mono faint">({p.in})</span></div>)}
          </div>
        ) : <span className="help">No parameters</span>}
        {e.body && <><div className="sw-h">Request body <span className="faint">application/json</span></div><Body draft={draft} model={e.body} /></>}
        <div className="sw-h">Responses</div>
        <div className="sw-table">
          <div className="sw-tr sw-th"><span>Code</span><span>Description</span></div>
          {e.responses.filter((r) => r.status).map((r, i) => (
            <div key={i} className="sw-tr"><span className="mono"><b>{r.status}</b></span><div className="stack" style={{ gap: 8, minWidth: 0 }}><span>{r.desc}</span>{r.model && <Body draft={draft} model={r.model} list={r.list} />}</div></div>
          ))}
        </div>
      </div>
    </details>
  )
}

/** Swagger UI-style documentation generated from the draft, grouped by tag. */
export default function SwaggerView({ draft }: { draft: Draft }) {
  const tags = [...new Set(draft.endpoints.map((e) => e.tag))]
  return (
    <div className="sw">
      <div className="sw-head"><div><b className="sw-title">{draft.title || 'Untitled API'}</b> <span className="sw-pill">{draft.version || '?'}</span> <span className="sw-pill">OAS 3.1</span></div>{draft.desc && <div className="muted">{draft.desc}</div>}</div>
      {!draft.endpoints.length && <div className="pad muted">Add an endpoint and the documentation is generated here.</div>}
      {tags.map((t) => (
        <section key={t || '_'}>
          <div className="sw-tag">{t || 'default'}</div>
          <div className="sw-ops">{draft.endpoints.filter((e) => e.tag === t).map((e, i) => <Op key={i} draft={draft} e={e} />)}</div>
        </section>
      ))}
    </div>
  )
}
