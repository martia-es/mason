import { useState } from 'react'
import { Banner, Button } from '@martia_es/react'
import { useGenerateContract } from '../../data/queries'
import { toSpec } from '../../domain/builder'
import { addToContract, guidedProblems, newGuidedResource, toResourceRequest } from '../../domain/patterns'
import { ResourceCard, defaultPattern } from './Guided'

/** The guided resource form of "New API", adding its endpoints to a contract that already exists. */
export default function AddResource({ doc, onAdd, onClose }: { doc: Record<string, unknown>; onAdd: (next: Record<string, unknown>) => void; onClose: () => void }) {
  const [resource, setResource] = useState(() => newGuidedResource('resource-1', defaultPattern()))
  const [error, setError] = useState('')
  const generate = useGenerateContract()
  const info = (doc.info ?? {}) as { title?: string; version?: string; description?: string }
  const common = { title: info.title ?? '', version: '1.0.0', desc: info.description ?? '' }

  const merge = (generated: Record<string, unknown>) => {
    try { onAdd(addToContract(doc, generated)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not add the resource.') }
  }
  const submit = () => {
    const problem = guidedProblems({ ...common, resources: [resource] })[0]
    if (problem) return setError(problem.charAt(0).toUpperCase() + problem.slice(1))
    setError('')
    if (resource.pattern === 'custom') return merge(toSpec({ ...common, models: resource.models, endpoints: resource.endpoints }) as Record<string, unknown>)
    generate.mutate(toResourceRequest(resource, common)!, {
      onSuccess: (text) => merge(JSON.parse(text) as Record<string, unknown>),
      onError: (e) => setError(e.message),
    })
  }

  return (
    <section aria-label="New resource" className="stack" style={{ gap: 10 }}>
      <ResourceCard resource={resource} index={0} canRemove={false} onRemove={onClose} onChange={(patch) => { setResource((r) => ({ ...r, ...patch })); setError('') }} />
      {error && <Banner tone="err">{error}</Banner>}
      <div className="row" style={{ gap: 10 }}>
        <Button size="sm" loading={generate.isPending} disabled={generate.isPending} onClick={submit}>Add to draft</Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </section>
  )
}
