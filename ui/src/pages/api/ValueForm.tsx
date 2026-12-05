import type { ReactNode } from 'react'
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
  return <Node value={value as Json} path="" rows={rows} onChange={(v) => onChange(v)} depth={0} />
}

function Node({ value, path, rows, onChange, depth }: { value: Json; path: string; rows: FieldRow[]; onChange: (v: Json) => void; depth: number }) {
  if (isObj(value)) return <ObjectNode value={value} path={path} rows={rows} onChange={onChange} depth={depth} />
  if (Array.isArray(value)) return <ArrayNode value={value} path={path} rows={rows} onChange={onChange} depth={depth} />
  return <Scalar value={value} row={rows.find((r) => r.path === path)} onChange={onChange} label={path || 'value'} />
}

function ObjectNode({ value, path, rows, onChange, depth }: { value: Record<string, Json>; path: string; rows: FieldRow[]; onChange: (v: Json) => void; depth: number }) {
  const keys = Object.keys(value)
  const missing = [...new Set(declaredKeys(path, rows))].filter((k) => !(k in value))
  const set = (k: string, v: Json) => onChange({ ...value, [k]: v })
  const drop = (k: string) => { const { [k]: _, ...rest } = value; onChange(rest) }
  return (
    <div className={cx('vf-obj', depth > 0 && 'nested')}>
      {!keys.length && <span className="faint small">No fields.</span>}
      {keys.map((k) => {
        const childPath = join(path, k)
        const row = rows.find((r) => r.path === childPath)
        const v = value[k]
        const complex = isObj(v) || Array.isArray(v)
        return (
          <div key={k} className={cx('vf-field', complex && 'complex')}>
            <div className="vf-label" title={row?.description || undefined}>
              <span className="mono">{k}</span>
              {row?.required && <span className="vf-req" title="Required">*</span>}
              <span className="faint vf-type">{row?.type.replace(/^enum\(.*\)$/, 'enum') ?? typeName(v)}</span>
              {!row?.required && <button type="button" className="vf-x" aria-label={`Remove ${childPath}`} title="Remove this field" onClick={() => drop(k)}>×</button>}
            </div>
            <Node value={v} path={childPath} rows={rows} onChange={(nv) => set(k, nv)} depth={depth + 1} />
          </div>
        )
      })}
      {missing.length > 0 && (
        <div className="row wrap" style={{ gap: 6 }}>
          {missing.map((k) => (
            <button key={k} type="button" className="vf-add" onClick={() => set(k, blankFor(join(path, k), rows))}>+ {k}</button>
          ))}
        </div>
      )}
    </div>
  )
}

function ArrayNode({ value, path, rows, onChange, depth }: { value: Json[]; path: string; rows: FieldRow[]; onChange: (v: Json) => void; depth: number }) {
  const itemPath = `${path}[]`
  const template = (): Json => (value.length ? structuredClone(value[value.length - 1]) : blankFor(itemPath, rows) ?? '')
  return (
    <div className={cx('vf-arr', depth > 0 && 'nested')}>
      {value.map((item, i) => (
        <div key={i} className="vf-item">
          <span className="faint small vf-idx">{i + 1}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Node value={item} path={itemPath} rows={rows} onChange={(nv) => onChange(value.map((x, j) => (j === i ? nv : x)))} depth={depth + 1} />
          </div>
          <button type="button" className="vf-x" aria-label={`Remove item ${i + 1}`} title="Remove item" onClick={() => onChange(value.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="vf-add" onClick={() => onChange([...value, template()])}>+ Add item</button>
    </div>
  )
}

function Scalar({ value, row, onChange, label }: { value: Json; row?: FieldRow; onChange: (v: Json) => void; label: string }) {
  const options = enumOf(row?.type)
  const t = row?.type ?? typeName(value)
  const field = (node: ReactNode) => <div className="vf-scalar">{node}</div>
  if (options) {
    return field(
      <select className="input" aria-label={label} value={String(value)} onChange={(e) => onChange(e.target.value)}>
        {!options.includes(String(value)) && <option value={String(value)}>{String(value)}</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>,
    )
  }
  if (t.startsWith('boolean') || typeof value === 'boolean') {
    return field(
      <div className="seg" role="radiogroup" aria-label={label}>
        {[true, false].map((b) => <button key={String(b)} type="button" role="radio" aria-checked={value === b} className={cx(value === b && 'on')} style={{ height: 32 }} onClick={() => onChange(b)}>{String(b)}</button>)}
      </div>,
    )
  }
  if (t.startsWith('integer') || t.startsWith('number') || typeof value === 'number') {
    return field(
      <input className="input mono" type="number" aria-label={label} value={value === null ? '' : String(value)}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />,
    )
  }
  return field(
    <input className="input" aria-label={label} placeholder={row?.description || undefined} value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value)} />,
  )
}

const typeName = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)
