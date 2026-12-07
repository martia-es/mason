import { Markdown } from '../lib/Markdown'
import { InfoTip } from './ui'
import type { FieldRow } from '../domain/types'

/** The fields of a request or response schema: name, type, whether it is required, and what it means. */
export function FieldTable({ rows }: { rows: FieldRow[] }) {
  if (!rows.length) return null
  return (
    <div className="card martia-card martia-card--flush fields" role="table" aria-label="Fields">
      <div className="tr th" role="row" style={{ gridTemplateColumns: 'minmax(120px,1.1fr) minmax(90px,.8fr) minmax(0,2fr)' }}><span>Field</span><span>Type</span><span>Description</span></div>
      {rows.map((f) => (
        <div key={f.path} className="tr" role="row" style={{ gridTemplateColumns: 'minmax(120px,1.1fr) minmax(90px,.8fr) minmax(0,2fr)', alignItems: 'start' }}>
          <span className="mono row" style={{ overflowWrap: 'anywhere', justifyContent: 'flex-start', gap: 6 }}>{f.path}{f.required && <span className="req" title="required"> *</span>}<InfoTip text={f.description || `No description is provided for ${f.path}.`} /></span>
          <span className="muted">{f.type}</span>
          <span className="stack" style={{ gap: 2 }}>
            <span><Markdown inline text={f.description} /></span>
            {f.constraints.length > 0 && <span className="faint small">{f.constraints.join(' · ')}</span>}
          </span>
        </div>
      ))}
    </div>
  )
}
