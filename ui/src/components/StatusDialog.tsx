import { useState } from 'react'
import { useAdvanceApi, useAdvanceVersion } from '../data/queries'
import { NEXT, NEXT_VERB } from '../domain/rules'
import type { Api, Version } from '../domain/types'
import { ModalActions, closeModal } from './overlay'

const NOTES = (version: boolean): Record<string, string[]> => ({
  published: ['It becomes visible to everyone in the catalog.', version ? 'Its contract can’t be edited afterwards.' : 'Publish at least one version so there is something to read.'],
  deprecated: ['Consumers will see a deprecation notice.', 'It keeps working; new integrations should use a replacement.'],
  retired: ['It stops being offered to consumers.', 'The test console is no longer available for it. This can’t be undone.'],
})

/** Confirms moving an API (or one of its versions) one step forward in its lifecycle. */
export function StatusDialog({ api, version }: { api: Api; version?: Version }) {
  const advanceApi = useAdvanceApi()
  const advanceVersion = useAdvanceVersion()
  const target = NEXT[version ? version.status : api.status]!
  const [sunset, setSunset] = useState(version?.sunset ?? '')
  const [successor, setSuccessor] = useState(version?.successor ?? '')
  const what = version ? `${api.name} ${version.v}` : api.name
  const askPlan = target === 'deprecated' && !!version
  // Publishing the API alone leaves its endpoints out of search: offer to publish the newest draft too.
  const draft = !version && target === 'published' && !api.versions.some((x) => x.status === 'published') ? api.versions.find((x) => x.status === 'draft') : undefined
  const [alsoDraft, setAlsoDraft] = useState(true)

  const apply = async () => {
    if (draft && alsoDraft) {
      closeModal()
      try { await advanceVersion.mutateAsync({ slug: api.slug, v: draft.v, target: 'published' }) } catch { return } // the mutation already reports the error
      advanceApi.mutate({ slug: api.slug, target })
      return
    }
    if (version) advanceVersion.mutate({ slug: api.slug, v: version.v, target, meta: askPlan ? { sunset, successor } : undefined })
    else advanceApi.mutate({ slug: api.slug, target })
    closeModal()
  }

  return (
    <>
      <h3 style={{ fontSize: 16 }}>{NEXT_VERB[target]} {what}?</h3>
      <ul className="muted" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5 }}>
        {NOTES(!!version)[target].map((n) => <li key={n}>{n}</li>)}
      </ul>
      {draft && (
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={alsoDraft} onChange={(e) => setAlsoDraft(e.target.checked)} />
          <span>Also publish version <span className="mono">{draft.v}</span>, so its endpoints appear in search.</span>
        </label>
      )}
      {askPlan && (
        <>
          <label className="f">Sunset date
            <input className="input mono" type="date" value={sunset} onChange={(e) => setSunset(e.target.value)} />
            <span className="help">Last date consumers can rely on this version.</span>
          </label>
          <label className="f">Successor version
            <select className="input" value={successor} onChange={(e) => setSuccessor(e.target.value)}>
              <option value="">{api.versions.some((x) => x.status === 'published' && x.v !== version!.v) ? 'Choose a successor' : 'No other published version'}</option>
              {api.versions.filter((x) => x.status === 'published' && x.v !== version!.v).map((x) => <option key={x.v} value={x.v}>{x.v}</option>)}
            </select>
            <span className="help">A published version of this API that consumers should move to.</span>
          </label>
        </>
      )}
      <ModalActions>
        <button className="btn ghost" onClick={closeModal}>Cancel</button>
        <button className="btn pri" onClick={apply}>{NEXT_VERB[target]}</button>
      </ModalActions>
    </>
  )
}
