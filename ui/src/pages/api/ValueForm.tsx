import { useState, type ReactNode } from 'react'
import type { FieldRow } from '../../domain/types'
import { cx } from '../../components/ui'

/**
 * A form for a JSON value, shaped by the value itself and labelled by the contract's field table
 * (`a.b`, `items[].id`): types, required marks, descriptions and enums come from the contract.
 */
type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

const isObj = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v)
const enumOf = (type?: string) => /^enum\((.*)\)$/.exec(type ?? '')?.[1].split(', ')
const join = (prefix: string, key: string) => (prefix ? `${prefix}.${key}` : key)

/** A blank value for a field the contract describes, used when adding array items or restoring fields. */
function blankFor(path: string, rows: FieldRow[]): Json {
  const row = rows.find((r) => r.path === path)
  const t = row?.type ?? ''
  const e = enumOf(t)
  if (e) return e[0]
  if (t.startsWith('array')) return []
  if (t.startsWith('object')) {
    const kids = rows.filter((r) => r.path.startsWith(`${path}.`) && !r.path.slice(path.length + 1).includes('.'))
    return Object.fromEntries(kids.map((k) => [k.path.slice(path.length + 1), blankFor(k.path, rows)]))
  }
  if (t.startsWith('integer') || t.startsWith('number')) return 0
  if (t.startsWith('boolean')) return false
  return ''
}

/** Direct children the contract declares for an object at `path` (top level when `path` is ''). */
const declaredKeys = (path: string, rows: FieldRow[]) =>
  rows.map((r) => r.path).filter((p) => (path ? p.startsWith(`${path}.`) : true)).map((p) => (path ? p.slice(path.length + 1) : p)).filter((k) => k && !k.includes('.') && !k.startsWith('['))
    .map((k) => k.replace(/\[\]$/, ''))

export function ValueForm({ value, rows, onChange }: { value: unknown; rows: FieldRow[]; onChange: (v: unknown) => void }) {
  return <div className="vf"><Node value={value as Json} path="" rows={rows} onChange={(v) => onChange(v)} /></div>
}

/** `integer(int64)` → `integer`, `enum(a, b)` → `enum`: enough to know what to type. */
const shortType = (row: FieldRow | undefined, v: Json) => (row?.type ?? typeName(v)).replace(/\(.*\)$/, '').replace(/<.*>$/, '')

function Node({ value, path, rows, onChange }: { value: Json; path: string; rows: FieldRow[]; onChange: (v: Json) => void }) {
  if (isObj(value)) return <ObjectNode value={value} path={path} rows={rows} onChange={onChange} />
  if (Array.isArray(value)) return <ArrayNode value={value} path={path} rows={rows} onChange={onChange} />
  return <Scalar value={value} row={rows.find((r) => r.path === path)} onChange={onChange} label={path || 'value'} />
}

/** One line of the form: name on the left, value on the right, remove on hover. */
function Line({ name, row, value, path, rows, onChange, onRemove, removeLabel }: {
  name: ReactNode; row?: FieldRow; value: Json; path: string; rows: FieldRow[]; onChange: (v: Json) => void; onRemove?: () => void; removeLabel: string
}) {
  const [open, setOpen] = useState(true)
  const complex = isObj(value) || Array.isArray(value)
  const remove = onRemove && <button type="button" className="vf-x" aria-label={removeLabel} title="Remove" onClick={onRemove}>×</button>
  const key = (
    <span className="vf-key" title={row?.description || undefined}>
      <span className="mono vf-name">{name}</span>
      {row?.required && <span className="vf-req" title="Required">*</span>}
      <span className="vf-type">{shortType(row, value)}</span>
    </span>
  )
  if (!complex) {
    return (
      <div className="vf-line">
        {key}
        <Scalar value={value} row={row} onChange={onChange} label={path || 'value'} />
        {remove ?? <span />}
      </div>
    )
  }
  const summary = Array.isArray(value) ? `${value.length} ${value.length === 1 ? 'item' : 'items'}` : `${Object.keys(value).length} fields`
  return (
    <div className="vf-group">
      <div className="vf-line vf-head">
        <button type="button" className="vf-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span className={cx('vf-caret', open && 'open')} aria-hidden>▸</span>{key}
        </button>
        <span className="vf-summary">{summary}</span>
        {remove ?? <span />}
      </div>
      {open && <div className="vf-children"><Node value={value} path={path} rows={rows} onChange={onChange} /></div>}
    </div>
  )
}

function ObjectNode({ value, path, rows, onChange }: { value: Record<string, Json>; path: string; rows: FieldRow[]; onChange: (v: Json) => void }) {
  const keys = Object.keys(value)
  const missing = [...new Set(declaredKeys(path, rows))].filter((k) => !(k in value))
  const set = (k: string, v: Json) => onChange({ ...value, [k]: v })
  const drop = (k: string) => { const { [k]: _, ...rest } = value; onChange(rest) }
  return (
    <div className="vf-list">
      {!keys.length && <span className="faint small vf-empty">No fields.</span>}
      {keys.map((k) => {
        const childPath = join(path, k)
        const row = rows.find((r) => r.path === childPath)
        return (
          <Line key={k} name={k} row={row} value={value[k]} path={childPath} rows={rows} onChange={(nv) => set(k, nv)}
            onRemove={row?.required ? undefined : () => drop(k)} removeLabel={`Remove ${childPath}`} />
        )
      })}
      {missing.length > 0 && (
        <div className="vf-more">
          <span className="faint small">Add field:</span>
          {missing.map((k) => (
            <button key={k} type="button" className="vf-add" onClick={() => set(k, blankFor(join(path, k), rows))}>+ {k}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function ArrayNode({ value, path, rows, onChange }: { value: Json[]; path: string; rows: FieldRow[]; onChange: (v: Json) => void }) {
  const itemPath = `${path}[]`
  const template = (): Json => (value.length ? structuredClone(value[value.length - 1]) : blankFor(itemPath, rows) ?? '')
  return (
    <div className="vf-list">
      {value.map((item, i) => (
        <Line key={i} name={`#${i + 1}`} row={rows.find((r) => r.path === itemPath)} value={item} path={itemPath} rows={rows}
          onChange={(nv) => onChange(value.map((x, j) => (j === i ? nv : x)))}
          onRemove={() => onChange(value.filter((_, j) => j !== i))} removeLabel={`Remove item ${i + 1}`} />
      ))}
      <div className="vf-more"><button type="button" className="vf-add" onClick={() => onChange([...value, template()])}>+ Add item</button></div>
    </div>
  )
}

function Scalar({ value, row, onChange, label }: { value: Json; row?: FieldRow; onChange: (v: Json) => void; label: string }) {
  const options = enumOf(row?.type)
  const t = row?.type ?? typeName(value)
  if (options) {
    return (
      <select className="martia-select vf-input" aria-label={label} value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {!options.includes(String(value)) && <option value={String(value)}>{String(value)}</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  if (t.startsWith('boolean') || typeof value === 'boolean') {
    return (
      <div className="seg martia-seg vf-bool" role="radiogroup" aria-label={label}>
        {[true, false].map((b) => <button key={String(b)} type="button" role="radio" aria-checked={value === b} className={cx('martia-seg__item', value === b && 'on')} onClick={() => onChange(b)}>{String(b)}</button>)}
      </div>
    )
  }
  if (t.startsWith('integer') || t.startsWith('number') || typeof value === 'number') {
    return (
      <input className="martia-input mono vf-input" type="number" aria-label={label} value={value === null ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
    )
  }
  return (
    <input className="martia-input vf-input" aria-label={label} placeholder={row?.description || undefined} value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value)} />
  )
}

const typeName = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
