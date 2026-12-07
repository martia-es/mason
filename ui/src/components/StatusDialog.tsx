import { useState } from 'react'
import { useAdvanceApi, useAdvanceVersion, useConsumerTests } from '../data/queries'
import { NEXT, NEXT_VERB } from '../domain/rules'
import type { Api, Version } from '../domain/types'
import type { TestEvidence } from '../data/repository'
import { ModalActions, closeModal } from './overlay'
import { Select } from './ui'
import { Button } from '@martia_es/react'

const NOTES = (version: boolean): Record<string, string[]> => ({
  published: ['It becomes visible to everyone in the catalog.', version ? 'Its contract can’t be edited afterwards.' : 'Its endpoints appear in search for other teams.'],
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
  const prev = version?.testEvidence
  const opKeys = api.ops.map((o) => `${o.method} ${o.path}`)
  const [hash, setHash] = useState(prev?.contract_sha256 ?? '')
  const [covered, setCovered] = useState<string[]>(prev?.covered_operations ?? [])
  const [ownerTotal, setOwnerTotal] = useState(prev ? String(prev.owner_tests_total) : '')
  const [ownerPassed, setOwnerPassed] = useState(prev ? String(prev.owner_tests_passed) : '')
  const [sampleId, setSampleId] = useState(prev?.consumer_sample_id ?? '')
  const [sampled, setSampled] = useState<string[]>([])
  const [commit, setCommit] = useState(prev?.commit ?? '')
  const [runUrl, setRunUrl] = useState(prev?.run_url ?? '')
  const [reportError, setReportError] = useState('')
  const approvedCases = (useConsumerTests(api.slug).data ?? []).filter((c) => c.approved)
  const what = version ? `${api.name} ${version.v}` : api.name
  const askPlan = target === 'deprecated' && !!version
  // Publishing a draft API publishes it together with its newest draft version, so its endpoints appear in search.
  const draft = !version && target === 'published' && !api.versions.some((x) => x.status === 'published') ? api.versions.find((x) => x.status === 'draft') : undefined

  const publishVersion = version ?? draft

  const apply = async () => {
    let evidence: TestEvidence | undefined
    if (target === 'published' && publishVersion) {
      const fail = (msg: string) => { setReportError(msg); return true }
      const total = Number(ownerTotal), passed = Number(ownerPassed)
      if (
        (!/^[0-9a-f]{64}$/.test(hash) && fail('Contract hash must be 64 lowercase hex characters.')) ||
        (hash !== publishVersion.contractSha256 && fail('The contract hash must match the selected version.')) ||
        (opKeys.some((k) => !covered.includes(k)) && fail('Every operation must be covered by the CI tests.')) ||
        ((!Number.isInteger(total) || total < opKeys.length) && fail(`Owner tests run must be a whole number, at least ${opKeys.length} (one per operation).`)) ||
        (passed !== total && fail('All owner tests must pass.')) ||
        (approvedCases.length > 0 && sampled.length === 0 && fail('Pick the consumer tests Mason sampled for this run.')) ||
        (sampled.length > 0 && !sampleId.trim() && fail('The consumer sample ID is required when consumer tests were run.'))
      ) return
      setReportError('')
      evidence = {
        contract_sha256: hash,
        covered_operations: opKeys,
        owner_tests_total: total,
        owner_tests_passed: passed,
        consumer_tests_total: sampled.length,
        consumer_tests_passed: sampled.length,
        consumer_test_ids_sampled: sampled,
        consumer_test_ids_passed: sampled,
        ...(sampleId.trim() ? { consumer_sample_id: sampleId.trim() } : {}),
        commit: commit.trim(),
        run_url: runUrl.trim(),
      }
    }
    if (draft) {
      try { await advanceVersion.mutateAsync({ slug: api.slug, v: draft.v, target: 'published', evidence }) } catch { return }
      closeModal()
      advanceApi.mutate({ slug: api.slug, target })
      return
    }
    if (version) advanceVersion.mutate({ slug: api.slug, v: version.v, target, meta: askPlan ? { sunset, successor } : undefined, evidence })
    else advanceApi.mutate({ slug: api.slug, target })
    closeModal()
  }

  return (
    <>
      <h3 style={{ fontSize: 16 }}>{NEXT_VERB[target]} {what}?</h3>
      <ul className="muted" style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5 }}>
        {NOTES(!!version)[target].map((n) => <li key={n}>{n}</li>)}
      </ul>
      {draft && <p className="muted" style={{ margin: 0 }}>This publishes the API and its version <span className="mono">{draft.v}</span> ({api.ops.length} endpoints) together.</p>}
      {target === 'published' && (version || draft) && (
        <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>CI test report</legend>
          <label className="f">Contract SHA-256 *
            <input className="martia-input mono" required value={hash} onChange={(e) => setHash(e.target.value.trim())} placeholder="64 hex characters" spellCheck={false} />
            <span className="help">From your CI run. Expected: <code className="mono">{publishVersion?.contractSha256}</code></span>
          </label>
          <div className="f">Covered operations *
            {api.ops.map((o) => {
              const k = `${o.method} ${o.path}`
              return (
                <label key={k} className="row" style={{ gap: 8 }}>
                  <input className="martia-check" type="checkbox" checked={covered.includes(k)} onChange={(e) => setCovered((c) => e.target.checked ? [...c, k] : c.filter((x) => x !== k))} />
                  <span className="mono">{k}</span>
                </label>
              )
            })}
            <span className="help">Every operation must be tested.</span>
          </div>
          <div className="row" style={{ gap: 12 }}>
            <label className="f" style={{ flex: 1 }}>Owner tests run *
              <input className="martia-input mono" type="number" min={opKeys.length} required value={ownerTotal} onChange={(e) => setOwnerTotal(e.target.value)} />
            </label>
            <label className="f" style={{ flex: 1 }}>Owner tests passed *
              <input className="martia-input mono" type="number" min={0} required value={ownerPassed} onChange={(e) => setOwnerPassed(e.target.value)} />
            </label>
          </div>
          {approvedCases.length > 0 && (
            <>
              <div className="f">Consumer tests run and passed *
                {approvedCases.map((c) => (
                  <label key={c.id} className="row" style={{ gap: 8 }}>
                    <input className="martia-check" type="checkbox" checked={sampled.includes(c.id)} onChange={(e) => setSampled((s) => e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id))} />
                    <span className="mono">{c.method.toUpperCase()} {c.path} → {c.expected_status}</span>
                  </label>
                ))}
                <span className="help">The cases in the sample Mason returned for this contract.</span>
              </div>
              <label className="f">Consumer sample ID *
                <input className="martia-input mono" value={sampleId} onChange={(e) => setSampleId(e.target.value)} spellCheck={false} />
              </label>
            </>
          )}
          <label className="f">Commit
            <input className="martia-input mono" value={commit} onChange={(e) => setCommit(e.target.value)} maxLength={100} spellCheck={false} />
          </label>
          <label className="f">CI run URL
            <input className="martia-input" type="url" value={runUrl} onChange={(e) => setRunUrl(e.target.value)} placeholder="https://…" />
          </label>
          {reportError && <span className="help" role="alert" style={{ color: 'var(--danger)' }}>{reportError}</span>}
        </fieldset>
      )}
      {askPlan && (
        <>
          <label className="f">Sunset date
            <input className="martia-input mono" type="date" value={sunset} onChange={(e) => setSunset(e.target.value)} />
            <span className="help">Last date consumers can rely on this version.</span>
          </label>
          <label className="f">Successor version
            <Select className="input" value={successor} onChange={(e) => setSuccessor(e.target.value)}>
              <option value="">{api.versions.some((x) => x.status === 'published' && x.v !== version!.v) ? 'Choose a successor' : 'No other published version'}</option>
              {api.versions.filter((x) => x.status === 'published' && x.v !== version!.v).map((x) => <option key={x.v} value={x.v}>{x.v}</option>)}
            </Select>
            <span className="help">A published version of this API that consumers should move to.</span>
          </label>
        </>
      )}
      <ModalActions>
        <Button variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button  onClick={apply}>{NEXT_VERB[target]}</Button>
      </ModalActions>
    </>
  )
}
