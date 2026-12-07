import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, Chip, cx } from '../../components/ui'
import { useAllVars, useBindings, useEnvs, useRemoveBinding, useSaveBinding, useVars } from '../../data/queries'
import { ENV_POLICY, REF_OK, baseUrlOk, bindingStatus } from '../../domain/envs'
import type { Api, Binding, GlobalEnv } from '../../domain/types'
import { VarList, VarMatrix } from './Vars'
import { Button, buttonClass } from '@martia_es/react'

function BindingEditor({ api, env, binding }: { api: Api; env: GlobalEnv; binding?: Binding }) {
  const save = useSaveBinding()
  const remove = useRemoveBinding()
  const [url, setUrl] = useState(binding?.url ?? '')
  const [creds, setCreds] = useState<Record<string, string>>({ ...(binding?.creds ?? {}) })
  const [urlErr, setUrlErr] = useState('')
  const [credErr, setCredErr] = useState<Record<string, string>>({})
  const pol = ENV_POLICY[env.policy]

  const submit = () => {
    const u = url.trim()
    const ce: Record<string, string> = {}
    Object.entries(creds).forEach(([s, v]) => {
      if (v.trim() && !REF_OK.test(v.trim())) ce[s] = 'Not allowed. References must look like env://MASON_SECRET_<NAME> (A–Z, 0–9, _), so an environment can never read unrelated server secrets.'
    })
    const ue = baseUrlOk(u) ? '' : 'Not allowed. Use an absolute http(s) URL without credentials, query or fragment.'
    setUrlErr(ue); setCredErr(ce)
    if (ue || Object.keys(ce).length) return
    save.mutate({ slug: api.slug, b: { name: env.name, url: u.replace(/\/$/, ''), creds: Object.fromEntries(Object.entries(creds).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])) } })
  }

  return (
    <Card title={<><span className="mono">{env.name}</span><span className="faint" style={{ fontWeight: 500 }}>on this API</span></>}
      action={binding && <Button variant="ghost" size="sm" onClick={() => remove.mutate({ slug: api.slug, name: env.name })}>Remove from this API</Button>}>
      <div className="b stack" style={{ gap: 14 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <Chip cls={env.policy === 'open' ? 'c-grey' : 'c-sand'}>{pol.label}</Chip>
          <span className="muted small">{env.desc || pol.text}</span>
        </div>
        <label className="f">Base URL
          <input className={cx('martia-input mono', urlErr && 'bad')} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.internal/v1" autoComplete="off" />
          <span className="help">Requests from the console go only here, and only to operations in the contract. You can use variables, such as <span className="mono">https://{'{{HOST}}'}/v2</span>.</span>
          {urlErr && <span className="help b">{urlErr}</span>}
        </label>
        <div className="stack" style={{ gap: 10 }}>
          <span className="faint small b">Credentials (optional): one reference per security scheme of the contract</span>
          {api.auth.map((s) => (
            <label key={s} className="f">
              <span className="row"><Chip cls="c-grey" mono>{s}</Chip></span>
              <input className={cx('martia-input mono', credErr[s] && 'bad')} value={creds[s] ?? ''} onChange={(e) => setCreds({ ...creds, [s]: e.target.value })} placeholder="env://MASON_SECRET_…" autoComplete="off" />
              {credErr[s] && <span className="help b">{credErr[s]}</span>}
            </label>
          ))}
        </div>
        <div className="row"><Button  onClick={submit}>{binding ? 'Save changes' : 'Add to this API'}</Button></div>
      </div>
    </Card>
  )
}

/**
 * Environments of one API: pick an environment, set how this API reaches it, and manage variables.
 * `compact` is the side-panel version of the Try API console.
 */
export default function EnvManager({ api, sel, onSel, compact }: { api: Api; sel: string; onSel: (name: string) => void; compact?: boolean }) {
  const envs = useEnvs()
  const bindings = useBindings(api.slug)
  const shared = useAllVars()['*'] ?? []
  useVars(api.slug)

  if (!envs.length)
    return (
      <Card><div className="empty martia-empty"><h3>No environments defined.</h3><p className="muted">Environments are shared by the whole platform. An administrator defines them first.</p><Link className={buttonClass({ variant: 'primary' })} to="/environments">Open Environments</Link></div></Card>
    )

  const env = envs.find((g) => g.name === sel) ?? envs.find((g) => bindings.some((b) => b.name === g.name)) ?? envs[0]
  const binding = bindings.find((b) => b.name === env.name)

  const list = (
    <Card title="Environments" action={<Link className={buttonClass({ variant: 'ghost', size: 'sm' })} to="/environments">Manage all →</Link>}>
      {envs.map((g) => {
        const b = bindings.find((x) => x.name === g.name)
        const s = bindingStatus(api, b)
        return (
          <button key={g.name} className="tr" onClick={() => onSel(g.name)}
            style={{ gridTemplateColumns: '64px minmax(0,1fr) auto', width: '100%', border: 0, borderTop: '1px solid var(--line)', background: g.name === env.name ? 'var(--accent-soft)' : 'none', cursor: 'pointer', textAlign: 'left' }}>
            <b className="mono">{g.name}</b>
            <span className="mono ell muted">{b ? b.url.replace(/^https?:\/\//, '') : '—'}</span>
            {s.k === 'none' ? <Chip cls="c-grey">Not set up</Chip>
              : s.k === 'gap' ? <Chip cls="c-rose">{api.auth.length - s.miss.length} of {api.auth.length}</Chip>
              : <Chip cls="c-mint">{api.auth.length} of {api.auth.length}</Chip>}
          </button>
        )
      })}
    </Card>
  )
  const editor = <BindingEditor key={env.name + JSON.stringify(binding)} api={api} env={env} binding={binding} />

  if (compact) return <div className="stack" style={{ gap: 14 }}>{list}{editor}<VarList api={api} envName={env.name} /></div>
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: '380px minmax(0,1fr)' }}>{list}{editor}</div>
      <VarMatrix scope={api.slug} shared={shared} title="Variables and secrets" hint={<>Rows marked <i>platform</i> are shared by every API and edited on the <Link className="b" to="/environments" style={{ textDecoration: 'underline' }}>Environments</Link> page; a key added here overrides them. Use them as <span className="mono">{'{{KEY}}'}</span> in the base URL.</>} />
    </div>
  )
}
