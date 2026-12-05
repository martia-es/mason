import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Banner, Method, cx } from '../../components/ui'
import { Picker } from '../../components/Picker'
import { useAllVars, useBindings, useEnvs, useVars } from '../../data/queries'
import { envPolicy, resolveUrl, varsFor } from '../../domain/envs'
import { ModalActions, closeModal, openModal } from '../../components/overlay'
import { STATUS_TEXT } from '../../domain/outcomes'
import { highlightJson } from '../../lib/html'
import { RequestPane, useRun } from './Workbench'
import { bodySpec, buildUrl, freshDraft, type Hit } from './model'
import { curlOf } from '../../domain/samples'
import { useSession } from './session'

/** Try one operation without leaving its documentation. Same engine as the console: proxy, audit, rules. */
export default function InlineTry({ h }: { h: Hit }) {
  const { a, o } = h
  const [draft, setDraft] = useState(() => freshDraft(o))
  const session = useSession()
  const bindings = useBindings(a.slug)
  const shared = useAllVars()['*'] ?? []
  const own = useVars(a.slug)
  const env = bindings.find((b) => b.name === session.envByApi[a.slug]) ?? bindings[0]
  const base = env ? resolveUrl(env.url, env.name, varsFor(shared, own)) : '{BASE_URL}'
  const url = buildUrl(base, a, o, draft.vals)
  const run = useRun(h, env, url, curlOf(a, o, base, bodySpec(a, o, draft)), draft)
  const envs = useEnvs()
  const ok = run.res && !run.res.err ? run.res : null
  const retired = a.status === 'retired'

  const send = () => {
    if (env && envPolicy(envs, env.name) === 'confirm') {
      openModal(
        <>
          <h3 style={{ fontSize: 16 }}>Send to {env.name}?</h3>
          <p className="muted"><span className="mono">{o.method} {o.path}</span> will reach a real environment.</p>
          <ModalActions>
            <button className="btn ghost" onClick={closeModal}>Cancel</button>
            <button className="btn pri" onClick={() => { closeModal(); run.send(false) }}>Send to {env.name}</button>
          </ModalActions>
        </>,
      )
      return
    }
    run.send(false)
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="urlbar">
        <Method m={o.method} big />
        {bindings.length ? (
          <Picker label="Environment" value={env?.name ?? ''} placeholder="Choose environment" options={bindings.map((b) => ({ value: b.name, label: b.name, dot: true }))} onChange={(name) => session.pickEnv(a.slug, name)} footer={<Link key="manage" className="env-menu-manage" to="/environments"><span>＋</span> Manage environments</Link>} />
        ) : <Link className="btn sec" style={{ height: 40, flex: 'none' }} to={`/apis/${a.slug}/environments`}>+ Create environment</Link>}
        <div className="urlbox" title={url}><span className="ell">{url}</span></div>
        <button className="btn pri" style={{ height: 40 }} disabled={!env || retired || run.busy} onClick={send}>Send</button>
      </div>
      <RequestPane h={h} draft={draft} setDraft={setDraft} env={env} />
      {run.busy && <p className="muted">Sending through Mason…</p>}
      {run.res?.err && <Banner kind={run.res.err.tone}><div className="stack" style={{ gap: 4 }}><b>{run.res.err.title}</b><span>{run.res.err.text}</span></div></Banner>}
      {ok && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row"><span className={cx('chip st', ok.status < 400 ? 'st-ok' : 'st-bad')}>{ok.status} {STATUS_TEXT[ok.status] ?? ''}</span><span className="mono faint">{ok.ms} ms · {ok.size} B</span></div>
          {ok.body ? <pre className="code" style={{ maxHeight: 280 }} dangerouslySetInnerHTML={{ __html: highlightJson(ok.body) }} /> : <p className="muted">(empty body)</p>}
        </div>
      )}
    </div>
  )
}
