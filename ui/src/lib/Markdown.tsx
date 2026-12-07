import { Fragment, type ReactNode } from 'react'

/**
 * A small, safe Markdown renderer for contract descriptions. It builds React elements (never HTML strings),
 * so nothing typed in a contract can become markup. Supported: paragraphs, `#` headings, bullet and numbered
 * lists, fenced code, `code`, **bold**, *italic*, and [links](https://…) (http, https and mailto only).
 */
const SAFE_URL = /^(https?:\/\/|mailto:)/i
const TOKEN = /(`[^`]+`)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g

export function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let n = 0
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    const key = n++
    if (m[1]) out.push(<code key={key}>{m[1].slice(1, -1)}</code>)
    else if (m[2] !== undefined && m[3] !== undefined) {
      if (SAFE_URL.test(m[3])) out.push(<a key={key} href={m[3]} target="_blank" rel="noopener noreferrer nofollow">{renderInline(m[2])}</a>)
      else out.push(m[0]) // not a link we allow: show it as typed
    } else if (m[4] !== undefined) out.push(<strong key={key}>{renderInline(m[4])}</strong>)
    else if (m[5] !== undefined) out.push(<em key={key}>{renderInline(m[5])}</em>)
    last = at + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const FENCE = /^\s*```/
const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/

type Block =
  | { t: 'p'; lines: string[] }
  | { t: 'h'; level: number; text: string }
  | { t: 'list'; ordered: boolean; items: string[] }
  | { t: 'code'; text: string }

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let para: string[] = []
  let list: Extract<Block, { t: 'list' }> | null = null
  const flush = () => {
    if (para.length) blocks.push({ t: 'p', lines: para })
    if (list) blocks.push(list)
    para = []
    list = null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let m: RegExpMatchArray | null
    if (FENCE.test(line)) {
      flush()
      const code: string[] = []
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) code.push(lines[i])
      blocks.push({ t: 'code', text: code.join('\n') })
    } else if ((m = line.match(HEADING))) {
      flush()
      blocks.push({ t: 'h', level: Math.min(6, m[1].length + 2), text: m[2] })
    } else if ((m = line.match(BULLET) ?? line.match(NUMBERED))) {
      const ordered = !BULLET.test(line)
      if (para.length || (list && list.ordered !== ordered)) flush()
      if (!list) list = { t: 'list', ordered, items: [] }
      list.items.push(m[1])
    } else if (!line.trim()) flush()
    else {
      if (list) flush()
      para.push(line.trim())
    }
  }
  flush()
  return blocks
}

/** Block Markdown, or just its inline formatting when `inline` is set (table cells, one-line summaries). */
export function Markdown({ text, inline }: { text: string; inline?: boolean }) {
  if (!text.trim()) return null
  if (inline) return <>{renderInline(text)}</>
  return (
    <div className="md">
      {parseBlocks(text).map((b, i) => {
        if (b.t === 'p') return <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{renderInline(l)}</Fragment>)}</p>
        if (b.t === 'code') return <pre key={i} className="code"><code>{b.text}</code></pre>
        if (b.t === 'h') { const H = `h${b.level}` as 'h3'; return <H key={i}>{renderInline(b.text)}</H> }
        const L = b.ordered ? 'ol' : 'ul'
        return <L key={i}>{b.items.map((x, j) => <li key={j}>{renderInline(x)}</li>)}</L>
      })}
    </div>
  )
}
