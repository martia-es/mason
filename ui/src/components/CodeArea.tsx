import type { KeyboardEvent, ReactNode } from 'react'
import { Button } from '@martia_es/react'
import { toast } from './overlay'

const TOKEN = /("(?:\\.|[^"\\\n])*"(\s*:)?)|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|(\b(?:true|false|null)\b)/g

function highlight(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let end = 0
  for (const m of text.matchAll(TOKEN)) {
    const cls = m[1] ? (m[2] ? 'k' : 's') : m[3] ? 'n' : 'l'
    out.push(text.slice(end, m.index), <span key={m.index} className={cls}>{m[0]}</span>)
    end = m.index + m[0].length
  }
  out.push(text.slice(end))
  return out
}

const parses = (text: string) => { try { JSON.parse(text); return true } catch { return false } }

/** A small code editor: highlighted text, indentation with Tab and Enter, copy and format. */
export function CodeArea({ value, onChange, label, json, placeholder }: { value: string; onChange: (v: string) => void; label: string; json?: boolean; placeholder?: string }) {
  const valid = !json || parses(value)
  const insert = (el: HTMLTextAreaElement, text: string) => {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end')
    onChange(el.value)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (e.key === 'Escape') return el.blur() // Tab indents, so Escape is the way out with the keyboard
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); insert(el, '  ') }
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      const line = el.value.slice(0, el.selectionStart).split('\n').at(-1)!
      insert(el, '\n' + line.match(/^\s*/)![0] + (/[{[]\s*$/.test(line) ? '  ' : ''))
    }
  }
  const copy = () => {
    if (!navigator.clipboard) return toast('This browser does not allow copying here.')
    navigator.clipboard.writeText(value).then(() => toast('Copied'), () => toast('Could not copy.'))
  }
  return (
    <div className="codearea">
      <div className="codearea-bar">
        <span className="mono">{json ? 'JSON' : 'Text'}</span>
        {!valid && <span className="bad-text" role="status">Not valid JSON yet</span>}
        <span className="sp" />
        {json && <Button type="button" variant="ghost" size="sm" disabled={!valid} onClick={() => onChange(JSON.stringify(JSON.parse(value), null, 2))}>Format</Button>}
        <Button type="button" variant="ghost" size="sm" onClick={copy}>Copy</Button>
      </div>
      <div className="codearea-scroll">
        <div className="codearea-stack">
          <pre aria-hidden="true">{highlight(value)}{'\n'}</pre>
          <textarea aria-label={label} value={value} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off"
            onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
        </div>
      </div>
    </div>
  )
}
