import { useState } from 'react'
import { useAdvanceApi, useAdvanceVersion, useConsumerTests } from '../data/queries'
import { NEXT, NEXT_VERB } from '../domain/rules'
import type { Api, Version } from '../domain/types'
import type { TestEvidence } from '../data/repository'
import { closeModal } from './overlay'
import { Banner, Button, Checkbox, Field, Input, Modal, SelectMenu } from '@martia_es/react'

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

  const saving = advanceVersion.isPending || advanceApi.isPending
  return (
    <Modal open onClose={closeModal} title={`${NEXT_VERB[target]} ${what}?`} size={target === 'published' ? 'lg' : 'md'} variant="plain"
      footer={<>
        <Button variant="ghost" onClick={closeModal}>Cancel</Button>
        <Button disabled={saving} loading={saving} onClick={apply}>{NEXT_VERB[target]}</Button>
      </>}>
      <div style={{ display: 'grid', gap: 20, minWidth: 0 }}>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {NOTES(!!version)[target].map((n) => <li key={n}>{n}</li>)}
        </ul>
        {draft && <p>This publishes the API and its version <span className="martia-mono">{draft.v}</span> ({api.ops.length} endpoints) together.</p>}
        {target === 'published' && publishVersion && (
          <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 16 }}>
            <legend style={{ fontWeight: 600, marginBottom: 12 }}>CI test report</legend>
            <Field label="Contract SHA-256 *" help={<>From your CI run. Expected: <code className="martia-mono" style={{ overflowWrap: 'anywhere' }}>{publishVersion.contractSha256}</code></>}>
              <Input className="martia-mono" required value={hash} onChange={(e) => setHash(e.target.value.trim())} placeholder="64 hex characters" spellCheck={false} />
            </Field>
            <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 8 }}>
              <legend style={{ marginBottom: 8 }}>Covered operations *</legend>
              {api.ops.map((o) => {
                const key = `${o.method} ${o.path}`
                return <Checkbox key={key} label={<span className="martia-mono" style={{ overflowWrap: 'anywhere' }}>{key}</span>} checked={covered.includes(key)}
                  onChange={(e) => setCovered((current) => e.target.checked ? [...current, key] : current.filter((x) => x !== key))} />
              })}
              <p>Every operation must be tested.</p>
            </fieldset>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 16 }}>
              <Field label="Owner tests run *"><Input className="martia-mono" type="number" min={opKeys.length} required value={ownerTotal} onChange={(e) => setOwnerTotal(e.target.value)} /></Field>
              <Field label="Owner tests passed *"><Input className="martia-mono" type="number" min={0} required value={ownerPassed} onChange={(e) => setOwnerPassed(e.target.value)} /></Field>
            </div>
            {approvedCases.length > 0 && <>
              <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'grid', gap: 8 }}>
                <legend style={{ marginBottom: 8 }}>Consumer tests run and passed *</legend>
                {approvedCases.map((c) => <Checkbox key={c.id} label={<span className="martia-mono" style={{ overflowWrap: 'anywhere' }}>{c.method.toUpperCase()} {c.path} → {c.expected_status}</span>} checked={sampled.includes(c.id)}
                  onChange={(e) => setSampled((current) => e.target.checked ? [...current, c.id] : current.filter((x) => x !== c.id))} />)}
                <p>The cases in the sample Mason returned for this contract.</p>
              </fieldset>
              <Field label="Consumer sample ID *"><Input className="martia-mono" value={sampleId} onChange={(e) => setSampleId(e.target.value)} spellCheck={false} /></Field>
            </>}
            <Field label="Commit"><Input className="martia-mono" value={commit} onChange={(e) => setCommit(e.target.value)} maxLength={100} spellCheck={false} /></Field>
            <Field label="CI run URL"><Input type="url" value={runUrl} onChange={(e) => setRunUrl(e.target.value)} placeholder="https://…" /></Field>
            {reportError && <Banner tone="err">{reportError}</Banner>}
          </fieldset>
        )}
        {askPlan && <>
          <Field label="Sunset date" help="Last date consumers can rely on this version."><Input className="martia-mono" type="date" value={sunset} onChange={(e) => setSunset(e.target.value)} /></Field>
          <Field label="Successor version" help="A published version of this API that consumers should move to.">
            <SelectMenu aria-label="Successor version" value={successor} onChange={setSuccessor} options={[
              { value: '', label: api.versions.some((x) => x.status === 'published' && x.v !== version!.v) ? 'Choose a successor' : 'No other published version' },
              ...api.versions.filter((x) => x.status === 'published' && x.v !== version!.v).map((x) => ({ value: x.v, label: x.v })),
            ]} />
          </Field>
        </>}
      </div>
    </Modal>
  )
}
