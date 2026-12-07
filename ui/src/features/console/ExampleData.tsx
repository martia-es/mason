import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon, Select } from '../../components/ui'
import { ModalActions, closeModal, openModal, toast } from '../../components/overlay'
import { canUseExampleSets, useDeleteExampleSet, useEnvs, useExampleSets, useSaveExampleSet, useTeams } from '../../data/queries'
import type { ExampleSet } from '../../data/repository'
import type { Binding } from '../../domain/types'
import { applyExampleSet, exampleFromDraft } from './exampleSets'
import type { Draft, Hit } from './model'
import { Button } from '@martia_es/react'

function SaveForm({ h, draft, env, existing }: { h: Hit; draft: Draft; env: string; existing?: ExampleSet }) {
  const save = useSaveExampleSet(h.a.slug)
  const [name, setName] = useState(existing?.name ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const submit = () => {
    const data = exampleFromDraft(h, draft, env)
    if (typeof data === 'string') { toast(data); return }
    save.mutate({ id: existing?.id, input: { ...data, name: name.trim(), description: description.trim() } }, { onSuccess: closeModal })
  }
  return (
    <form className="stack" style={{ gap: 14 }} onSubmit={(e) => { e.preventDefault(); submit() }}>
      <h3 style={{ fontSize: 16 }}>{existing ? 'Update example data' : 'Save as example data'}</h3>
      <p className="muted small">Everyone who can see this API will be able to load these values for <span className="mono">{h.o.method} {h.o.path}</span> in <b>{env}</b>. Credentials are never stored: Mason adds them from the environment.</p>
      <label className="f">Name
        <input className="martia-input" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Existing order with items" autoComplete="off" />
      </label>
      <label className="f">Description <span className="faint" style={{ fontWeight: 400 }}>optional</span>
        <input className="martia-input" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this case shows or returns" autoComplete="off" />
      </label>
      <ModalActions>
        <Button type="button" variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button type="submit"  disabled={!name.trim() || save.isPending}>{existing ? 'Update' : 'Save'}</Button>
      </ModalActions>
    </form>
  )
}

/** Picker of the owner team's example data for this operation and environment (only where an admin allows it). */
export function ExampleData({ h, env, draft, setDraft }: { h: Hit; env: Binding | undefined; draft: Draft; setDraft: (d: Draft) => void }) {
  const { a, o } = h
  const envs = useEnvs()
  const teams = useTeams()
  const sets = useExampleSets(a.slug).data ?? []
  const del = useDeleteExampleSet(a.slug)
  const [picked, setPicked] = useState('')
  if (!canUseExampleSets() || !env) return null
  const allowed = envs.find((e) => e.name === env.name)?.allowsExampleSets ?? false
  const isOwner = teams.some((t) => t.slug === a.owner)
  if (!allowed) {
    return isOwner ? <span className="faint small">No example data in {env.name}. <Link to={`/environments?env=${env.name}`} style={{ textDecoration: 'underline' }}>An admin can allow it</Link> (never in production).</span> : null
  }
  const mine = sets.filter((s) => s.environment === env.name && s.method === o.method && s.path === o.path)
  const current = mine.find((s) => s.id === picked)
  const pick = (id: string) => {
    setPicked(id)
    const s = mine.find((x) => x.id === id)
    if (s) setDraft(applyExampleSet(h, draft, s))
  }
  if (!mine.length && !isOwner) return null
  return (
    <div className="row small" style={{ gap: 8 }}>
      <span className="muted">Example data</span>
      {mine.length > 0 ? (
        <Select className="input" style={{ width: 260, height: 30 }} aria-label="Example data" value={current ? current.id : ''} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose a case to fill the request…</option>
          {mine.map((s) => <option key={s.id} value={s.id} title={s.description}>{s.name}</option>)}
        </Select>
      ) : <span className="faint">none yet for {env.name}</span>}
      {current?.description && <span className="faint ell" style={{ maxWidth: 320 }} title={current.description}>{current.description}</span>}
      {isOwner && (
        <>
          <Button variant="soft" size="sm" onClick={() => openModal(<SaveForm h={h} draft={draft} env={env.name} />)}>{Icon.plus()}Save current as example</Button>
          {current && <Button variant="ghost" size="sm" onClick={() => openModal(<SaveForm h={h} draft={draft} env={env.name} existing={current} />)}>Update “{current.name}”</Button>}
          {current && <Button variant="ghost" size="sm" onClick={() => del.mutate(current.id, { onSuccess: () => setPicked('') })}>Delete</Button>}
        </>
      )}
    </div>
  )
}
