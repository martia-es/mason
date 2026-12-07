import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { Card, Chip, Empty, Select } from '../../components/ui'
import { ModalActions, closeModal, openModal } from '../../components/overlay'
import { useAddDep, useApis, useDeps, useRemoveDep } from '../../data/queries'
import type { Api, Dependency } from '../../domain/types'
import { Button } from '@martia_es/react'

function AddDependency({ a, options }: { a: Api; options: Api[] }) {
  const add = useAddDep()
  const [target, setTarget] = useState(options[0]?.slug ?? '')
  const [note, setNote] = useState('')
  return (
    <>
      <h3 style={{ fontSize: 16 }}>Add API dependency</h3>
      <label className="f">API called by {a.name}
        <Select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
          {options.map((x) => <option key={x.slug} value={x.slug}>{x.name} · {x.slug}</option>)}
        </Select>
      </label>
      <label className="f">Reason<input className="martia-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What does this API use it for?" /></label>
      <ModalActions>
        <Button variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button  onClick={() => { if (target) add.mutate({ api: a.slug, target, note: note.trim() || 'Dependency recorded by the owning team.' }); closeModal() }}>Add dependency</Button>
      </ModalActions>
    </>
  )
}

export default function Dependencies() {
  const a = useOutletContext<Api>()
  const apis = useApis()
  const all = useDeps()
  const remove = useRemoveDep()
  const deps = all.filter((d) => d.api === a.slug)
  const inbound = all.filter((d) => d.target === a.slug)
  const options = apis.filter((x) => x.slug !== a.slug && !deps.some((d) => d.target === x.slug))

  const rows = (list: Dependency[]) =>
    list.map((d) => {
      const other = apis.find((x) => x.slug === (d.api === a.slug ? d.target : d.api))
      return (
        <div key={d.api + d.target} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.5fr) auto' }}>
          <Link to={`/apis/${other?.slug}`} className="b">{other?.name ?? d.api}</Link>
          <span className="muted">{d.note}</span>
          {d.api === a.slug
            ? <Button variant="ghost" size="sm" onClick={() => remove.mutate({ api: a.slug, target: d.target })}>Remove</Button>
            : <Chip>depends on this API</Chip>}
        </div>
      )
    })

  return (
    <>
      <div className="row wrap">
        <div className="ph"><div className="t"><h2>API dependencies</h2><p className="muted">Record which APIs this service calls, and see who relies on it before you change or retire it.</p></div></div>
        <span className="sp" />
        <Button  disabled={!options.length} onClick={() => openModal(<AddDependency a={a} options={options} />)}>Add dependency</Button>
      </div>
      <Card title="Depends on" count={deps.length}>{deps.length ? rows(deps) : <Empty>No dependencies declared.</Empty>}</Card>
      <Card title="Used by" count={inbound.length}>{inbound.length ? rows(inbound) : <Empty>No dependent APIs.</Empty>}</Card>
    </>
  )
}
