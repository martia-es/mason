import { Chip, Empty } from '../../components/ui'
import { SEVERITY } from '../../domain/drafts'
import type { ContractChange } from '../../domain/types'

/** What a contract change does to existing clients, most severe first (the service already sorts them). */
export function ChangeList({ changes, base }: { changes: ContractChange[]; base: string }) {
  if (!changes.length) return <Empty>No change against {base} that clients could notice.</Empty>
  return (
    <>
      {changes.map((c, i) => (
        <div key={i} className="tr" style={{ gridTemplateColumns: '96px minmax(0,1fr)' }}>
          <Chip cls={SEVERITY[c.severity].cls}>{SEVERITY[c.severity].label}</Chip>
          <div style={{ minWidth: 0 }}><div className="mono ell" title={c.location}>{c.location}</div><div className="muted">{c.message}</div></div>
        </div>
      ))}
    </>
  )
}
