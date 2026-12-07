import { MAX_UPLOAD, isFile, type FilePart, type Row } from './model'
import { Icon, InfoTip, Select, cx } from '../../components/ui'
import { FIELD_TYPES, type Field, type FieldType } from './fields'
import { Button } from '@martia_es/react'

/** Reads a chosen file as base64 (what the proxy takes inside JSON). */
function readFile(f: File): Promise<FilePart['b64']> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(f)
  })
}

const blank = (): Row => ({ name: '', value: '' })

/** Key/value rows for a form body, or text and file parts for a multipart body. */
export function RowsEditor({ rows, onChange, files, hint, noun = 'field', nameHint = 'name', requiredNames = [], descriptions = {} }: { rows: (Row | FilePart)[]; onChange: (r: (Row | FilePart)[]) => void; files?: boolean; hint: React.ReactNode; noun?: string; nameHint?: string; requiredNames?: string[]; descriptions?: Record<string, string> }) {
  const required = new Set(requiredNames)
  const set = (i: number, p: Row | FilePart) => onChange(rows.map((r, j) => (j === i ? p : r)))
  const remove = (i: number) => onChange(rows.filter((_, j) => j !== i))
  return (
    <div className="stack" style={{ gap: 8 }}>
      {rows.map((p, i) => (
        <div className="row" key={i} style={{ flexWrap: 'nowrap' }}>
          <input className="martia-input mono" style={{ maxWidth: 200 }} value={p.name} placeholder={nameHint} aria-label="Name" autoComplete="off" readOnly={required.has(p.name)} onChange={(e) => set(i, { ...p, name: e.target.value })} />
          <InfoTip text={descriptions[p.name] || (p.name ? `No description is provided for ${p.name}.` : 'Enter a field name to see its description.')} />
          {isFile(p) ? (
            <>
              <input className="martia-input" type="file" aria-label={`File for ${p.name || 'part'}`}
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return set(i, { ...p, filename: '', type: '', b64: '', size: 0 })
                  if (f.size > MAX_UPLOAD) { e.target.value = ''; return set(i, { ...p, filename: `${f.name} is ${Math.ceil(f.size / 1024)} KB, over the ${MAX_UPLOAD / 1024} KB limit`, type: '', b64: '', size: 0 }) }
                  set(i, { ...p, filename: f.name, type: f.type, b64: await readFile(f), size: f.size })
                }} />
              {p.filename && !p.b64 && <span className="help">{p.filename}</span>}
            </>
          ) : (
            <input className="martia-input mono" value={p.value} placeholder="value" aria-label="Value" autoComplete="off" onChange={(e) => { if (!required.has(p.name) || e.target.value !== '') set(i, { ...p, value: e.target.value }) }} />
          )}
          <Button variant="ghost" size="sm" aria-label={`Remove ${p.name || 'row'}`} title={required.has(p.name) ? 'Required field' : undefined} disabled={required.has(p.name)} onClick={() => remove(i)}>✕</Button>
        </div>
      ))}
      <div className="row">
        <Button variant="outline" size="sm" onClick={() => onChange([...rows, blank()])}>Add {files ? 'text part' : noun}</Button>
        {files && <Button variant="outline" size="sm" onClick={() => onChange([...rows, { name: '', filename: '', type: '', b64: '', size: 0 }])}>Add file</Button>}
      </div>
      <span className="help">{hint}</span>
    </div>
  )
}

/** The body as a list of fields: name, what it holds and its value. Mason picks the wire format from the contract. */
export function FieldsEditor({ fields, onChange, requiredNames = [], descriptions = {} }: { fields: Field[]; onChange: (f: Field[]) => void; requiredNames?: string[]; descriptions?: Record<string, string> }) {
  const required = new Set(requiredNames)
  const set = (i: number, f: Field) => onChange(fields.map((x, j) => (j === i ? f : x)))
  const retype = (f: Field, type: FieldType): Field =>
    type === 'file' ? { name: f.name, type, value: '', file: { filename: '', type: '', b64: '', size: 0 } }
      : { name: f.name, type, value: type === 'boolean' ? (f.value === 'true' ? 'true' : 'false') : f.type === 'file' ? '' : f.value }
  return (
    <div className="fields">
      {fields.map((f, i) => (
        <div className="fields__row" key={i}>
          <div className="fields__name">
            <input className="martia-input mono" value={f.name} placeholder="name" aria-label="Name" autoComplete="off" readOnly={required.has(f.name)} onChange={(e) => set(i, { ...f, name: e.target.value })} />
            <InfoTip text={descriptions[f.name] || (f.name ? `No description is provided for ${f.name}.` : 'Enter a field name to see its description.')} />
          </div>
          <Select className="input" aria-label={`Type of ${f.name || 'field'}`} value={f.type} onChange={(e) => set(i, retype(f, e.target.value as FieldType))}>
            {FIELD_TYPES.map(([t, l]) => <option key={t} value={t}>{l}</option>)}
          </Select>
          {f.type === 'file' ? (
            <label className={cx('input fields__file', f.file?.b64 && 'has')}>
              <input type="file" aria-label={`File for ${f.name || 'field'}`}
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  if (!file) return set(i, { ...f, file: { filename: '', type: '', b64: '', size: 0 } })
                  if (file.size > MAX_UPLOAD) { e.target.value = ''; return set(i, { ...f, file: { filename: `${file.name} is ${Math.ceil(file.size / 1024)} KB, over the ${MAX_UPLOAD / 1024} KB limit`, type: '', b64: '', size: 0 } }) }
                  set(i, { ...f, file: { filename: file.name, type: file.type, b64: await readFile(file), size: file.size } })
                }} />
              <span className="ell">{f.file?.filename || 'Choose a file…'}</span>
            </label>
          ) : f.type === 'boolean' ? (
            <Select className="input" aria-label="Value" value={f.value === 'true' ? 'true' : 'false'} onChange={(e) => set(i, { ...f, value: e.target.value })}>
              <option value="true">true</option><option value="false">false</option>
            </Select>
          ) : (
            <input className="martia-input mono" value={f.value} inputMode={f.type === 'number' ? 'decimal' : undefined} placeholder={f.type === 'json' ? '{"key": "value"} or [1, 2]' : 'value'} aria-label="Value" autoComplete="off" onChange={(e) => set(i, { ...f, value: e.target.value })} />
          )}
          <Button variant="ghost" size="sm" aria-label={`Remove ${f.name || 'field'}`} title={required.has(f.name) ? 'Required field' : undefined} disabled={required.has(f.name)} onClick={() => onChange(fields.filter((_, j) => j !== i))}>✕</Button>
        </div>
      ))}
      <div><Button variant="outline" size="sm" onClick={() => onChange([...fields, { name: '', type: 'text', value: '' }])}>{Icon.plus()} Add field</Button></div>
    </div>
  )
}
