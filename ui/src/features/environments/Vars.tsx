import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, Empty, Hint, Select, cx } from '../../components/ui'
import { ModalActions, closeModal, openModal, toast } from '../../components/overlay'
import { useAddVar, useAllVars, useEnvs, useRemoveVar, useSetVar, useVars } from '../../data/queries'
import { REF_OK, VAR_KEY, varsFor } from '../../domain/envs'
import type { Api, VarRow } from '../../domain/types'
import { Button } from '@martia_es/react'

export const SecretChip = () => <span className="chip c-sand">secret</span>

/** One value cell. Commits on blur or Enter; a secret must be a reference, never the value. */
export function VarCell({ scope, row, env }: { scope: string; row: VarRow; env: string }) {
  const set = useSetVar()
  const value = row.vals[env] ?? ''
  const [bad, setBad] = useState(false)
  const commit = (raw: string) => {
    const v = raw.trim()
    if (v === value) return setBad(false)
    if (row.secret && v && !REF_OK.test(v)) {
      setBad(true)
      return toast('A secret must be a reference like env://MASON_SECRET_<NAME>')
    }
    setBad(false)
    set.mutate({ scope, key: row.key, env, value: v })
  }
  return (
    <input
      key={value}
      className={cx('martia-input mono', bad && 'bad')}
      style={{ height: 34, minWidth: 0 }}
      defaultValue={value}
      placeholder={row.secret ? 'env://MASON_SECRET_…' : 'value'}
      aria-label={`${row.key} in ${env}`}
      autoComplete="off"
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

export function AddVarDialog({ scope, env }: { scope: string; env?: string }) {
  const envs = useEnvs()
  const rows = useVars(scope)
  const add = useAddVar()
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState(false)
  const [val, setVal] = useState('')
  const [err, setErr] = useState('')
  const submit = () => {
    const k = key.trim().toUpperCase()
    const v = val.trim()
    const bad = !VAR_KEY.test(k)
      ? 'Key: capital letters, numbers and underscores, starting with a letter.'
      : rows.some((r) => r.key === k) ? 'That key already exists here.'
      : secret && v && !REF_OK.test(v) ? 'A secret must be a reference like env://MASON_SECRET_<NAME>.' : ''
    if (bad) return setErr(bad)
    add.mutate({ scope, key: k, secret, env, value: v })
    closeModal()
    toast(`${k} added to ${envs.length} environments`)
  }
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Add a variable or secret</h3>
      <label className="f">Key<input className="martia-input mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="TENANT_ID" autoComplete="off" autoFocus /></label>
      <label className="f">Type
        <Select className="input" value={secret ? 'secret' : 'var'} onChange={(e) => setSecret(e.target.value === 'secret')}>
          <option value="var">Variable (plain value)</option><option value="secret">Secret (reference to a secret)</option>
        </Select>
      </label>
      {env && <label className="f">Value in <span className="mono">{env}</span> (optional)<input className="martia-input mono" value={val} onChange={(e) => setVal(e.target.value)} autoComplete="off" /></label>}
      {err && <span className="help b">{err}</span>}
      <p className="help">{scope === '*' ? 'Available to every API.' : 'Available only to this API.'} The key is created in all {envs.length} environments; fill in the values for each one.</p>
      <ModalActions><Button variant="ghost" onClick={closeModal}>Cancel</Button><Button  onClick={submit}>Add</Button></ModalActions>
    </>
  )
}

/** Key × environment grid. Every key exists in every environment. */
export function VarMatrix({ scope, title, hint, shared = [] }: { scope: string; title: string; hint: React.ReactNode; shared?: VarRow[] }) {
  const envs = useEnvs()
  const own = useVars(scope)
  const rows = varsFor(shared, own)
  const remove = useRemoveVar()
  const cols = `minmax(150px,1.1fr) ${envs.map(() => 'minmax(130px,1fr)').join(' ')} 44px`
  return (
    <Card title={title} count={rows.length} action={<Button variant="outline" size="sm" onClick={() => openModal(<AddVarDialog scope={scope} />)}>+ Add</Button>}>
      {rows.length ? (
        <>
          <div className="tr th" style={{ gridTemplateColumns: cols }}><span>Key</span>{envs.map((e) => <span key={e.name} className="mono">{e.name}</span>)}<span /></div>
          {rows.map((r) => (
            <div key={r.key} className="tr" style={{ gridTemplateColumns: cols }}>
              <span className="row" style={{ gap: 8, minWidth: 0 }}>
                <b className="mono ell">{r.key}</b>{r.secret && <SecretChip />}
                {r.from === 'platform' && <Link className="faint small" to="/environments" title="Shared by every API. Edit it on the Environments page.">platform</Link>}
              </span>
              {r.from === 'platform'
                ? <>
                    {envs.map((e) => <span key={e.name} className={cx('mono ell', !r.vals[e.name] && 'muted')}>{r.vals[e.name] ? (r.secret ? '•••••• (reference set)' : r.vals[e.name]) : '—'}</span>)}
                    <span />
                  </>
                : <>
                    {envs.map((e) => <VarCell key={e.name} scope={scope} row={r} env={e.name} />)}
              <Button variant="ghost" size="sm" aria-label={`Delete ${r.key}`} title="Delete from every environment" onClick={() => remove.mutate({ scope, key: r.key })}>×</Button>
                  </>}
            </div>
          ))}
        </>
      ) : <Empty>Nothing here yet.</Empty>}
      <Hint>{hint} A new key is created in every environment, so they never drift apart. Secrets hold a reference such as <span className="mono">env://MASON_SECRET_…</span>, never the value.</Hint>
    </Card>
  )
}

/** The variables an API sees in one environment (shared ones are read-only here). */
export function VarList({ api, envName }: { api: Api; envName: string }) {
  const shared = useAllVars()['*'] ?? []
  const own = useVars(api.slug)
  const rows = varsFor(shared, own)
  return (
    <Card title="Variables and secrets" count={rows.length} action={<Button variant="outline" size="sm" onClick={() => openModal(<AddVarDialog scope={api.slug} env={envName} />)}>+ Add</Button>}>
      {rows.map((r) => (
        <div key={r.key} className="f" style={{ padding: '10px 18px', borderTop: '1px solid var(--line)' }}>
          <span className="row" style={{ gap: 8 }}>
            <b className="mono">{r.key}</b>{r.secret && <SecretChip />}
            {r.from === 'platform' && <Link className="faint small" to="/environments" title="Shared by every API. Edit it on the Environments page.">platform</Link>}
          </span>
          {r.from === 'platform'
            ? <span className={cx('mono ell', !r.vals[envName] && 'muted')}>{r.vals[envName] ? (r.secret ? '•••••• (reference set)' : r.vals[envName]) : `Not set in ${envName}`}</span>
            : <VarCell scope={api.slug} row={r} env={envName} />}
        </div>
      ))}
      {!rows.length && <Empty>No variables yet.</Empty>}
    </Card>
  )
}
