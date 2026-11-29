import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Banner, Card } from '../components/ui'
import { repo } from '../data/repository'
import { usePolicies, useSavePolicy, useTeams } from '../data/queries'
import { RULES_META } from '../domain/rules'
import type { PolicyState, RulePolicy } from '../domain/types'
import { Crumb } from '../layout/AppShell'
import { toast } from '../components/overlay'

const EMPTY: PolicyState = { threshold: '', rules: {} }

function toYaml(scope: string, p: PolicyState) {
  const set = RULES_META.filter((r) => p.rules[r.id])
  const pad = scope === 'default' ? '    ' : '      '
  const rules = set.map((r) => `${pad}${r.id}:\n${pad}  enabled: ${p.rules[r.id].enabled}\n${pad}  severity: ${p.rules[r.id].severity}\n`).join('') || `${pad}{}\n`
  return scope === 'default'
    ? `version: 1\ndefault:\n  block_below: ${p.threshold || 'null'}\n  rules:\n${rules}`
    : `version: 1\norganizations:\n  ${scope}:\n    block_below: ${p.threshold || 'null'}\n    rules:\n${rules}`
}

export default function Policies() {
  const [params] = useSearchParams()
  const scope = params.get('team') ?? 'default'
  // One editor per scope: switching scope remounts it with that policy's values.
  return <PolicyEditor key={scope} scope={scope} />
}

function PolicyEditor({ scope }: { scope: string }) {
  const policies = usePolicies()
  const teams = useTeams()
  const save = useSavePolicy()
  const [, setParams] = useSearchParams()
  const [draft, setDraft] = useState<PolicyState>(() => structuredClone(policies[scope] ?? EMPTY))
  const owner = teams.find((t) => t.slug === scope)
  const readOnly = repo().policiesReadOnly === true

  const rule = (id: string): RulePolicy => draft.rules[id] ?? { enabled: true, severity: 'warning' }
  const patch = (id: string, p: Partial<RulePolicy>) => setDraft({ ...draft, rules: { ...draft.rules, [id]: { ...rule(id), ...p } } })

  const submit = () => {
    const t = draft.threshold.trim()
    if (t && (!Number.isInteger(Number(t)) || Number(t) < 0 || Number(t) > 100)) return toast('Threshold must be an integer from 0 to 100')
    save.mutate({ scope, p: { ...draft, threshold: t } })
  }

  return (
    <>
      <Crumb items={[{ to: '/', label: 'Catalog' }, { label: 'Policies' }]} />
      <div className="ph wide">
        <div className="t"><h1>Lint policies</h1><div className="muted">Set contract quality rules by team. Policies are versioned as YAML.</div></div>
        <span className="sp" />{!readOnly && <button className="btn pri" onClick={submit}>Save policy</button>}
      </div>
      {readOnly && <Banner>These policies live in <span className="mono">lint-policies.yaml</span> and are changed with a pull request. This page shows what is in force.</Banner>}
      <section className="card pad">
        <div className="row two" style={{ gap: 18, alignItems: 'end', display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
          <label className="f">Policy scope
            <select className="input" value={scope} onChange={(e) => setParams(e.target.value === 'default' ? {} : { team: e.target.value }, { replace: true })}>
              <option value="default">Default for all teams</option>
              {teams.map((t) => <option key={t.slug} value={t.slug}>{t.name} · {t.slug}</option>)}
            </select>
            <span className="help">{owner ? `Overrides the default policy for ${owner.name}.` : 'Applied when a team has no custom policy.'}</span>
          </label>
          <label className="f">Block imports below score
            <input className="input mono" type="number" min={0} max={100} placeholder="No blocking threshold" value={draft.threshold} disabled={readOnly} onChange={(e) => setDraft({ ...draft, threshold: e.target.value })} />
            <span className="help">Imports scoring below this value are rejected. Leave empty to report findings only.</span>
          </label>
        </div>
      </section>
      <div className="pol">
      <Card title="Design rules" count={RULES_META.length}>
        <div className="tr th" style={{ gridTemplateColumns: 'minmax(0,1fr) 110px 150px' }}><span>Rule</span><span>Status</span><span>Severity</span></div>
        {RULES_META.map((r) => {
          const c = rule(r.id)
          return (
            <div key={r.id} className="tr" style={{ gridTemplateColumns: 'minmax(0,1fr) 110px 150px' }}>
              <div><b>{r.label}</b><div className="help mono">{r.id}</div></div>
              <label className="row"><input type="checkbox" checked={c.enabled} disabled={readOnly} onChange={(e) => patch(r.id, { enabled: e.target.checked })} />Enabled</label>
              <select className="input" style={{ height: 32 }} value={c.severity} disabled={readOnly} onChange={(e) => patch(r.id, { severity: e.target.value as RulePolicy['severity'] })}>
                <option>error</option><option>warning</option><option>info</option>
              </select>
            </div>
          )
        })}
      </Card>
      <Card title="Versioned policy source" action={<span className="chip">YAML</span>}><pre className="code">{toYaml(scope, draft)}</pre></Card>
      </div>
    </>
  )
}
