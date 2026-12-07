import { useRef, useState, type KeyboardEvent } from 'react'
import { Markdown } from '../lib/Markdown'

/** Textarea with a small formatting toolbar and a Write/Preview toggle. The preview uses the same safe renderer as read views. */
export function MarkdownEditor({ value, onChange, placeholder, label, rows = 4, hint = 'Markdown supported', maxLength = 10000, onKeyDown }: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  label: string
  rows?: number
  hint?: string
  maxLength?: number
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  const [preview, setPreview] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const format = (prefix: string, suffix = prefix, fallback = 'text') => {
    const element = area.current
    if (!element) return
    const start = element.selectionStart, end = element.selectionEnd
    const selected = value.slice(start, end) || fallback
    onChange(`${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`)
    requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + prefix.length, start + prefix.length + selected.length) })
  }
  return <div className="markdown-editor">
    <div className="markdown-editor__toolbar" role="toolbar" aria-label="Markdown formatting">
      <button type="button" disabled={preview} onClick={() => format('## ', '', 'Heading')} aria-label="Heading">H</button>
      <button type="button" disabled={preview} onClick={() => format('**')} aria-label="Bold"><strong>B</strong></button>
      <button type="button" disabled={preview} onClick={() => format('*')} aria-label="Italic"><em>I</em></button>
      <button type="button" disabled={preview} onClick={() => format('`')} aria-label="Code">{'</>'}</button>
      <button type="button" disabled={preview} onClick={() => format('[', '](https://)', 'link')} aria-label="Link">Link</button>
      <button type="button" disabled={preview} onClick={() => format('- ', '', 'item')} aria-label="Bullet list">• List</button>
      <span className="markdown-editor__spacer" />
      <button type="button" className={preview ? 'is-active' : ''} onClick={() => setPreview(!preview)}>{preview ? 'Write' : 'Preview'}</button>
    </div>
    {preview
      ? <div className="markdown-preview">{value.trim() ? <Markdown text={value} /> : <p className="help">Nothing to preview yet.</p>}</div>
      : <textarea ref={area} className="martia-textarea" aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} rows={rows} maxLength={maxLength} />}
    <div className="markdown-editor__hint">{hint}</div>
  </div>
}
