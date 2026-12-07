import { Card, Chip, Method } from '../../components/ui'
import { Link } from 'react-router-dom'
import { descOf } from '../../domain/samples'
import type { Api, Operation } from '../../domain/types'
import { Markdown } from '../../lib/Markdown'
import { buttonClass } from '@martia_es/react'

function authentication(auth: string[]) {
  if (!auth.length) return <p className="muted">This endpoint does not require credentials.</p>
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="muted">This endpoint requires one of the authentication methods declared by the API. Configure the matching credential for your environment; Mason adds it to each request.</p>
      {auth.map((scheme) => {
        const key = scheme.toLowerCase()
        const apiKey = key.includes('apikey')
        const bearer = key.includes('bearer') || key.includes('oauth')
        const instruction = apiKey
          ? 'Mason sends the credential in the X-Api-Key header.'
          : bearer
            ? 'Mason sends the credential as a bearer token in the Authorization header.'
            : 'Mason applies this credential according to the security scheme in the API contract.'
        return <div key={scheme} className="row wrap">
          <Chip mono>{scheme}</Chip><span>{instruction}</span>
        </div>
      })}
      <p className="help">To set it up, open Environments, choose the environment you will call, and add a credential for the matching scheme. The secret stays hidden in Mason.</p>
    </div>
  )
}

/** Shared endpoint reference. Field-level request details stay in the interactive request pane. */
export function OperationDocs({ a, o, expanded = true }: { a: Api; o: Operation; expanded?: boolean }) {
  const d = descOf(a, o)
  const responses = o.doc?.responses ?? []
  return (
    <div className="stack operation-guide" style={{ gap: 12 }}>
      {expanded && <>
        <Card title="What this endpoint does">
          <div className="b stack" style={{ gap: 8 }}>
            {o.summary && <h3>{o.summary}</h3>}
            {d ? <div className="muted"><Markdown text={d.text} /></div> : <p className="muted">The API contract does not include a description for this endpoint.</p>}
          </div>
        </Card>

        <Card title="How to call it">
          <div className="b stack" style={{ gap: 10 }}>
            <div className="row wrap"><Method m={o.method} /><span className="mono">{o.path}</span>{o.stream && <Chip>SSE stream</Chip>}</div>
            <ol className="operation-guide-steps">
              <li>Choose an environment to provide the base URL.</li>
              <li>Fill in the request values in the console. Required values are marked there, and the <b>(i)</b> icon explains each field.</li>
              {o.doc?.body && <li>Send the request body as <span className="mono">{o.doc.body.mediaTypes.join(' or ') || o.doc.body.mediaType}</span>{o.doc.body.required ? ' (required).' : ' (optional).'}</li>}
              <li>Select <b>Send</b>. Mason combines the environment URL with the endpoint path and applies the configured authentication.</li>
            </ol>
            <div><Link className={buttonClass({ variant: 'ghost', size: 'sm' })} to={`/apis/${a.slug}/environments`}>Manage environments and credentials →</Link></div>
            {o.stream && <p className="help">This endpoint keeps the connection open and delivers events as they arrive. Use the Stream action to read them.</p>}
          </div>
        </Card>

        <Card title="Authentication">
          <div className="b">{authentication(a.auth)}</div>
        </Card>

        {responses.length > 0 && <Card title="Responses">
          <div className="b stack" style={{ gap: 10 }}>
            <p className="muted">The contract documents these outcomes for this endpoint:</p>
            {responses.map((r) => <div key={r.status} className="row wrap">
              <Chip mono>{r.status}</Chip><span className="muted">{r.description || 'No response description is provided.'}</span>
            </div>)}
            <p className="help">To inspect a live payload, send the request and review the Response pane.</p>
          </div>
        </Card>}
      </>}
    </div>
  )
}
