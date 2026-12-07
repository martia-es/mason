import { useState } from 'react'
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom'
import { Banner, Button, Segmented, Spinner, buttonClass } from '@martia_es/react'
import { canEditDraftVersion, useUpdateDraftVersion, useVersionContract } from '../../data/queries'
import type { Api } from '../../domain/types'
import { ContractWorkspace, EDIT_MODES, type EditMode } from '../../features/evolution/ContractWorkspace'

/** Edit the unpublished contract in place; published versions keep the evolution workflow. */
export default function UnpublishedEditor() {
  const api = useOutletContext<Api>()
  const { version = '' } = useParams()
  const selected = api.versions.find((v) => v.v === version)
  const contract = useVersionContract(api.slug, version)
  if (!selected || selected.status !== 'draft' || !canEditDraftVersion()) return <Banner tone="warn" title="This version cannot be edited here.">Only unpublished draft versions can be changed. <Link to={`/apis/${api.slug}/versions`}>Back to versions</Link></Banner>
  if (contract.isError) return <Banner tone="err" title="Could not load the draft.">{contract.error.message}<Button variant="outline" onClick={() => contract.refetch()}>Retry</Button></Banner>
  if (contract.data === undefined || !selected.contractSha256) return <Spinner label="Loading the draft…" />
  return <Editor key={`${version}:${selected.contractSha256}`} api={api} version={version} initial={contract.data} hash={selected.contractSha256} />
}

function Editor({ api, version, initial, hash }: { api: Api; version: string; initial: string; hash: string }) {
  const [text, setText] = useState(initial)
  const [mode, setMode] = useState<EditMode>('visual')
  const [problem, setProblem] = useState('')
  const save = useUpdateDraftVersion()
  const navigate = useNavigate()
  const changed = text !== initial
  const edit = (next: string) => { setText(next); setProblem('') }
  return (
    <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
      <div className="editbar">
        <h2>Edit draft {version}</h2>
        <Segmented aria-label="How to edit" value={mode} onChange={setMode} options={EDIT_MODES} />
        <span className="sp" />
        <span className="faint small">Saving reruns design checks and clears CI evidence.</span>
        <Link className={buttonClass({ variant: 'ghost', size: 'sm' })} to={`/apis/${api.slug}`}>Cancel</Link>
        <Button size="sm" loading={save.isPending} disabled={!changed || save.isPending} onClick={() => save.mutate({ slug: api.slug, version, text, expectedHash: hash }, {
          onSuccess: () => navigate(`/apis/${api.slug}`), onError: (error) => setProblem(error.message),
        })}>Save draft</Button>
      </div>
      {problem && <Banner tone="err" title="The draft was not saved.">{problem}</Banner>}
      <div aria-busy={save.isPending} style={{ minWidth: 0 }}>
        <ContractWorkspace text={text} mode={mode} onMode={setMode} changes={[]} onChange={edit} />
      </div>
    </div>
  )
}
