import { useState } from 'react'
import { SCALARS, addField, edit, fieldRows, objectSchema, removeField, setField, type Doc, type FieldPatch, type FieldRow } from '../../domain/contractEdit'
import { Txt } from './Txt'
import { Select } from '../../components/ui'
import { Button } from '@martia_es/react'

const COLS = 'minmax(110px,1fr) 112px 58px minmax(110px,1.4fr) 56px 28px'
const NUMERIC = ['integer', 'number']

/** Properties of the object schema found by `find`, editable one by one. `find` runs on a copy of the document. */
export function SchemaFields({ doc, find, onChange }: { doc: Doc; find: (d: Doc) => unknown; onChange: (next: Doc) => void }) {
  const [open, setOpen] = useState<string | undefined>()
  const found = objectSchema(doc, find(doc))
  if (!found) {
    return <p className="help">This schema isn’t a plain object (it is a list of values, a union, or missing). Change it in the <b>Code</b> tab.</p>
  }
  const mutate = (fn: (schema: Record<string, unknown>) => void) =>
    onChange(edit(doc, (d) => { const s = objectSchema(d, find(d)); if (s) fn(s.schema) }))
  const rows = fieldRows(doc, found.schema)
  const set = (name: string, patch: FieldPatch) => mutate((s) => setField(s, name, patch))

  return (
    <div className="stack" style={{ gap: 8 }}>
      {found.shared && <p className="help">Shared schema <span className="mono">{found.shared}</span>{found.list ? ' (a list of them)' : ''}: changes here apply everywhere it is used.</p>}
      {rows.length > 0 && (
        <div className="pr-grid" style={{ gridTemplateColumns: COLS }}>
          <span className="pr-h">Field</span><span className="pr-h">Type</span><span className="pr-h">Required</span><span className="pr-h">Description</span><span /><span />
          {rows.map((r) => <FieldLine key={r.name} r={r} open={open === r.name} toggle={() => setOpen(open === r.name ? undefined : r.name)} set={(p) => set(r.name, p)} remove={() => mutate((s) => removeField(s, r.name))} />)}
        </div>
      )}
      <div><Button variant="soft" size="sm" onClick={() => mutate(addField)}>+ Add field</Button></div>
    </div>
  )
}

function FieldLine({ r, open, toggle, set, remove }: { r: FieldRow; open: boolean; toggle: () => void; set: (p: FieldPatch) => void; remove: () => void }) {
  const numeric = NUMERIC.includes(r.type)
  return (
    <>
      <div className="pr-row">
        <Txt className="martia-input mono" aria-label={`Name of ${r.name}`} value={r.name} onCommit={(v) => set({ name: v.trim() })} />
        {r.readonly
          ? <span className="mono faint ell" title="Change it in the Code tab">{r.type}</span>
          : <Select className="input" aria-label={`Type of ${r.name}`} value={r.type} onChange={(e) => set({ type: e.target.value })}>
              {[...SCALARS, 'object'].map((t) => <option key={t}>{t}</option>)}
            </Select>}
        <label className="pr-check"><input className="martia-check" type="checkbox" aria-label={`${r.name} is required`} checked={r.required} onChange={(e) => set({ required: e.target.checked })} /></label>
        <Txt className="martia-input" aria-label={`Description of ${r.name}`} value={r.description} placeholder="What it is" onCommit={(v) => set({ description: v })} />
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={toggle} title="Format, allowed values, limits">{open ? 'Less' : 'More'}</Button>
        <Button variant="ghost" size="sm" className="danger" aria-label={`Remove ${r.name}`} onClick={remove}>×</Button>
      </div>
      {open && !r.readonly && (
        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, padding: '4px 0 8px 12px', borderLeft: '2px solid var(--line)' }}>
          <label className="f">Format<Txt className="martia-input mono" value={r.format} placeholder="uuid, date-time…" onCommit={(v) => set({ format: v.trim() })} /></label>
          <label className="f">Allowed values<Txt className="martia-input mono" value={r.enum} placeholder="a, b, c" onCommit={(v) => set({ enum: v })} /></label>
          {!numeric && <label className="f">Pattern<Txt className="martia-input mono" value={r.pattern} placeholder="^[A-Z]+$" onCommit={(v) => set({ pattern: v })} /></label>}
          {!numeric && <label className="f">Min length<Txt className="martia-input mono" inputMode="numeric" value={r.minLength} onCommit={(v) => set({ minLength: v.trim() })} /></label>}
          {!numeric && <label className="f">Max length<Txt className="martia-input mono" inputMode="numeric" value={r.maxLength} onCommit={(v) => set({ maxLength: v.trim() })} /></label>}
          {numeric && <label className="f">Minimum<Txt className="martia-input mono" inputMode="decimal" value={r.minimum} onCommit={(v) => set({ minimum: v.trim() })} /></label>}
          {numeric && <label className="f">Maximum<Txt className="martia-input mono" inputMode="decimal" value={r.maximum} onCommit={(v) => set({ maximum: v.trim() })} /></label>}
        </div>
      )}
    </>
  )
}

