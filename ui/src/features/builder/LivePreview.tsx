import { useMemo } from 'react'
import { Card, Chip, Score } from '../../components/ui'
import { usePolicies } from '../../data/queries'
import { applyPolicy, parseSpec } from '../../domain/openapi'

/** What Mason will find in the contract, recomputed on every edit (no button needed). */
export default function LivePreview({ contract }: { contract: string }) {
  const policies = usePolicies()
  const { sp, fs, score } = useMemo(() => {
    const sp = parseSpec(contract)
    return { sp, ...applyPolicy(sp, undefined, policies.default) }
  }, [contract, policies])
  return (
    <div className="stack bld-live" style={{ gap: 14 }}>
      <Card title="Live preview" action={sp.ops.length > 0 && <Score n={score} />}>
        <div className="b stack" style={{ gap: 6, paddingTop: 4 }}>
          <b>{sp.title || <span className="faint">Untitled API</span>} <span className="mono faint">{sp.version}</span></b>
          <span className="help">{sp.ops.length} {sp.ops.length === 1 ? 'operation' : 'operations'}. Score uses the default policy; the owner team’s policy applies on import.</span>
        </div>
      </Card>
      <Card title="Design findings" count={fs.length || 'none'} className={fs.length ? 'findings' : undefined}>
        {fs.length ? fs.map((f, i) => <div key={i} className="tr" style={{ gridTemplateColumns: '150px minmax(0,1fr)' }}><Chip cls="bad" mono>{f[0]}</Chip><span>{f[1]}</span></div>) : <div className="pad muted">{sp.ops.length ? 'Nothing to review.' : 'Findings appear once there are endpoints.'}</div>}
      </Card>
    </div>
  )
}
