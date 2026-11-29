import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Card, Chip, Empty, cx } from '../components/ui'
import { ModalActions, closeModal, openModal } from '../components/overlay'
import { useAllBindings, useAllVars, useApis, useCreateEnv, useDeleteEnv, useEnvs, useRemoveVar, useUpdateEnv } from '../data/queries'
import { ENV_NAME, ENV_POLICY, bindingStatus } from '../domain/envs'
import type { Policy } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { AddVarDialog, SecretChip, VarCell, VarMatrix } from '../features/environments/Vars'

function AddEnvDialog() {
  const envs = useEnvs()
  const create = useCreateEnv()
  const [, setParams] = useSearchParams()
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [policy, setPolicy] = useState<Policy>('open')
  const [err, setErr] = useState('')
  const submit = () => {
    const n = name.trim()
    const bad = !ENV_NAME.test(n) ? 'Name: lowercase letters, numbers and dashes.' : envs.some((g) => g.name === n) ? 'That name already exists.' : ''
    if (bad) return setErr(bad)
    create.mutate({ name: n, desc: desc.trim(), policy })
    setParams({ env: n }, { replace: true })
    closeModal()
  }
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Add an environment</h3>
      <label className="f">Name<input className="input mono" value={name} onChange={(e) => setName(e.target.value)} placeholder="qa" autoComplete="off" autoFocus /></label>
      <label className="f">Description<input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="What is this environment for?" autoComplete="off" /></label>
      <label className="f">Test console protection
        <select className="input" value={policy} onChange={(e) => setPolicy(e.target.value as Policy)}>
          {Object.entries(ENV_POLICY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
      </label>
      {err && <span className="help b">{err}</span>}
      <ModalActions><button className="btn ghost" onClick={closeModal}>Cancel</button><button className="btn pri" onClick={submit}>Add</button></ModalActions>
    </>
  )
}

export default function Environments() {
  const envs = useEnvs()
  const apis = useApis()
  const bindings = useAllBindings()
  const shared = useAllVars()['*'] ?? []
  const update = useUpdateEnv()
  const del = useDeleteEnv()
  const removeVar = useRemoveVar()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [showUnset, setShowUnset] = useState(false)
  const compare = params.get('compare') === '1'
  const sel = envs.find((g) => g.name === params.get('env')) ?? envs[0]

  const head = (
    <div className="ph wide"><div className="t"><h1>Environments</h1><div className="muted" style={{ maxWidth: 720 }}>Where your APIs run. Each environment has its own rules, variables and secrets, and each API says how to reach it.</div></div></div>
  )

  if (!sel)
    return (
      <>
        <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Environments' }]} />
        {head}
        <Card><div className="empty"><h3>No environments yet.</h3><p className="muted">Create the first one, such as dev or prod.</p><button className="btn pri" onClick={() => openModal(<AddEnvDialog />)}>Add environment</button></div></Card>
      </>
    )

  const stat = (slug: string) => {
    const a = apis.find((x) => x.slug === slug)!
    return bindingStatus(a, (bindings[slug] ?? []).find((b) => b.name === sel.name))
  }
  const rowsAll = [...apis].sort((x, y) => Number(stat(x.slug).k === 'none') - Number(stat(y.slug).k === 'none') || x.name.localeCompare(y.name))
  const ok = apis.filter((a) => stat(a.slug).k === 'ok').length
  const gap = apis.filter((a) => stat(a.slug).k === 'gap').length
  const none = apis.length - ok - gap
  const rows = showUnset ? rowsAll : rowsAll.filter((a) => stat(a.slug).k !== 'none')
  const used = apis.filter((a) => (bindings[a.slug] ?? []).some((b) => b.name === sel.name)).length
  const others = envs.length - 1
  const pol = ENV_POLICY[sel.policy]

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Environments' }]} />
      {head}
      <div className="row wrap" style={{ gap: 8 }}>
        {envs.map((g) => (
          <button key={g.name} className={cx('dom', g.name === sel.name && !compare && 'on')} onClick={() => setParams({ env: g.name }, { replace: true })}>{g.name}</button>
        ))}
        <button className="dom" onClick={() => openModal(<AddEnvDialog />)}>+ Add</button>
        <span className="sp" />
        <button className={cx('btn sm', compare ? 'dark' : 'sec')} aria-pressed={compare} onClick={() => setParams(compare ? { env: sel.name } : { env: sel.name, compare: '1' }, { replace: true })}>Compare environments</button>
      </div>

      {compare ? (
        <>
          <p className="muted" style={{ maxWidth: 720 }}>Every shared key across all {envs.length} environments. Use it to spot a value that is missing in one of them.</p>
          <VarMatrix scope="*" title="Shared variables and secrets" hint="Available to every API." />
        </>
      ) : (
        <div className="row two" style={{ gap: 14, alignItems: 'flex-start', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.25fr)' }}>
          <div className="stack" style={{ gap: 14 }}>
            <Card title="Settings">
              <div className="b stack" style={{ gap: 20 }}>
                <label className="f">Description
                  <input key={sel.name + sel.desc} className="input" defaultValue={sel.desc} placeholder="What is this environment for?" autoComplete="off"
                    onBlur={(e) => e.target.value.trim() !== sel.desc && update.mutate({ name: sel.name, patch: { desc: e.target.value.trim() } })} />
                </label>
                <div className="stack" style={{ gap: 8 }}>
                  <span className="faint small b">Test console protection</span>
                  <p className="help">Applies only to requests someone sends from Mason’s Try API console. It never changes the API itself or real traffic.</p>
                  <div className="card" style={{ overflow: 'hidden' }}>
                    {(Object.entries(ENV_POLICY) as [Policy, (typeof ENV_POLICY)[Policy]][]).map(([k, v], i) => {
                      const on = sel.policy === k
                      return (
                        <button key={k} className="tr" onClick={() => update.mutate({ name: sel.name, patch: { policy: k } })}
                          style={{ gridTemplateColumns: '24px minmax(0,1fr)', width: '100%', border: 0, borderTop: i ? '1px solid var(--line)' : 0, background: on ? 'var(--accent-soft)' : 'none', cursor: 'pointer', textAlign: 'left', alignItems: 'flex-start' }}>
                          <span style={{ width: 14, height: 14, marginTop: 4, borderRadius: '50%', border: `1.5px solid ${on ? 'var(--accent)' : '#bdbdbd'}`, background: on ? 'var(--accent)' : '#fff', boxShadow: 'inset 0 0 0 2.5px #fff' }} />
                          <span><b>{v.label}</b><br /><span className="muted small">{v.text}</span><br /><span className="faint small">{v.example}</span></span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="row wrap" style={{ gap: 12, borderTop: '1px solid var(--line)', paddingTop: 16 }}>
                  <button className="btn ghost sm" disabled={used > 0} onClick={() => del.mutate(sel.name)}>Delete {sel.name}</button>
                  <span className="help">{used ? `In use by ${used} API${used > 1 ? 's' : ''}. Remove it from them first.` : 'Not used by any API.'}</span>
                </div>
              </div>
            </Card>
            <Card title="Variables and secrets" count={shared.length} action={<button className="btn sec sm" onClick={() => openModal(<AddVarDialog scope="*" env={sel.name} />)}>+ Add</button>}>
              {shared.length ? shared.map((r) => (
                <div key={r.key} className="tr" style={{ gridTemplateColumns: 'minmax(150px,.8fr) minmax(0,1.6fr) 44px' }}>
                  <span className="row" style={{ gap: 8, minWidth: 0 }}><b className="mono ell">{r.key}</b>{r.secret && <SecretChip />}</span>
                  <VarCell scope="*" row={r} env={sel.name} />
                  <button className="btn ghost sm" aria-label={`Delete ${r.key}`} title="Delete from every environment" onClick={() => removeVar.mutate({ scope: '*', key: r.key })}>×</button>
                </div>
              )) : <Empty>Nothing here yet. Variables are shared by every API: use them as <span className="mono">{'{{KEY}}'}</span> in a base URL.</Empty>}
              <div className="pad faint small" style={{ borderTop: '1px solid var(--line)' }}>
                Values shown are for <b>{sel.name}</b>. Adding a key here also creates it, empty, in the other {others} environment{others === 1 ? '' : 's'}. Secrets hold a reference such as <span className="mono">env://MASON_SECRET_…</span>, never the value. Each API can add its own on its Environments tab.
              </div>
            </Card>
          </div>
          <Card title={`APIs in ${sel.name}`} action={<span className="row" style={{ gap: 10 }}><Chip cls={sel.policy === 'open' ? 'c-grey' : 'c-sand'} title="Test console protection">{pol.label}</Chip><span className="faint small" style={{ fontWeight: 500 }}>{ok} ready{gap ? ` · ${gap} incomplete` : ''} · {none} not set up</span></span>}>
            {rows.length ? rows.map((a) => {
              const b = (bindings[a.slug] ?? []).find((x) => x.name === sel.name)
              const s = stat(a.slug)
              return (
                <button key={a.slug} className="tr hov" onClick={() => navigate(`/apis/${a.slug}/environments?env=${sel.name}`)}
                  style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.3fr) 220px', width: '100%', border: 0, borderTop: '1px solid var(--line)', background: 'none', cursor: 'pointer', textAlign: 'left' }}>
                  <b className="ell">{a.name}</b>
                  <span className="mono ell muted">{b ? b.url.replace(/^https?:\/\//, '') : '—'}</span>
                  <span>{s.k === 'ok' ? <Chip cls="c-mint">Ready</Chip> : s.k === 'gap' ? <Chip cls="c-rose">Missing {s.miss.join(', ')}</Chip> : <Chip cls="c-grey">Not set up</Chip>}</span>
                </button>
              )
            }) : <Empty>No API uses this environment yet.</Empty>}
            {none > 0 && (
              <div className="pad" style={{ borderTop: '1px solid var(--line)' }}>
                <button className="btn ghost sm" onClick={() => setShowUnset(!showUnset)}>{showUnset ? 'Hide' : 'Show'} {none} API{none > 1 ? 's' : ''} not set up</button>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
