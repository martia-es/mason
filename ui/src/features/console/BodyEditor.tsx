import { MAX_UPLOAD, isFile, type FilePart, type Row } from './model'
import { InfoTip } from '../../components/ui'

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
          <input className="input mono" style={{ maxWidth: 200 }} value={p.name} placeholder={nameHint} aria-label="Name" autoComplete="off" readOnly={required.has(p.name)} onChange={(e) => set(i, { ...p, name: e.target.value })} />
          <InfoTip text={descriptions[p.name] || (p.name ? `No description is provided for ${p.name}.` : 'Enter a field name to see its description.')} />
          {isFile(p) ? (
            <>
              <input className="input" type="file" aria-label={`File for ${p.name || 'part'}`}
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (!f) return set(i, { ...p, filename: '', type: '', b64: '', size: 0 })
                  if (f.size > MAX_UPLOAD) { e.target.value = ''; return set(i, { ...p, filename: `${f.name} is ${Math.ceil(f.size / 1024)} KB, over the ${MAX_UPLOAD / 1024} KB limit`, type: '', b64: '', size: 0 }) }
                  set(i, { ...p, filename: f.name, type: f.type, b64: await readFile(f), size: f.size })
                }} />
              {p.filename && !p.b64 && <span className="help">{p.filename}</span>}
            </>
          ) : (
            <input className="input mono" value={p.value} placeholder="value" aria-label="Value" autoComplete="off" onChange={(e) => { if (!required.has(p.name) || e.target.value !== '') set(i, { ...p, value: e.target.value }) }} />
          )}
          <button className="btn ghost sm" aria-label={`Remove ${p.name || 'row'}`} title={required.has(p.name) ? 'Required field' : undefined} disabled={required.has(p.name)} onClick={() => remove(i)}>✕</button>
        </div>
      ))}
      <div className="row">
        <button className="btn sec sm" onClick={() => onChange([...rows, blank()])}>Add {files ? 'text part' : noun}</button>
        {files && <button className="btn sec sm" onClick={() => onChange([...rows, { name: '', filename: '', type: '', b64: '', size: 0 }])}>Add file</button>}
      </div>
      <span className="help">{hint}</span>
    </div>
  )
}
