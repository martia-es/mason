import { useRef, useState } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useCreateDiscussion, useDiscussions, useReplyDiscussion } from '../../data/queries'
import type { Api, DiscussionAudience, DiscussionThread } from '../../domain/types'

function renderMarkdown(markdown: string) {
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const inline = (text: string) => escape(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[(.+?)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
  return markdown.split('\n').map((line) => {
    if (line.startsWith('### ')) return `<h4>${inline(line.slice(4))}</h4>`
    if (line.startsWith('## ')) return `<h3>${inline(line.slice(3))}</h3>`
    if (line.startsWith('# ')) return `<h2>${inline(line.slice(2))}</h2>`
    if (line.startsWith('> ')) return `<blockquote>${inline(line.slice(2))}</blockquote>`
    if (/^[-*] /.test(line)) return `<li>${inline(line.slice(2))}</li>`
    return line ? `<p>${inline(line)}</p>` : '<br />'
  }).join('')
}

function MarkdownPreview({ value }: { value: string }) {
  return <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(value) }} />
}

function MarkdownEditor({ value, onChange, placeholder, label, rows = 4 }: {
  value: string; onChange: (value: string) => void; placeholder: string; label: string; rows?: number
}) {
  const [preview, setPreview] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const format = (prefix: string, suffix = prefix) => {
    const element = area.current
    if (!element) return
    const start = element.selectionStart, end = element.selectionEnd
    const selected = value.slice(start, end) || 'text'
    onChange(`${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`)
    requestAnimationFrame(() => { element.focus(); element.setSelectionRange(start + prefix.length, start + prefix.length + selected.length) })
  }
  return <div className="markdown-editor">
    <div className="markdown-editor__toolbar" role="toolbar" aria-label="Markdown formatting">
      <button type="button" onClick={() => format('**')} aria-label="Bold"><strong>B</strong></button>
      <button type="button" onClick={() => format('*')} aria-label="Italic"><em>I</em></button>
      <button type="button" onClick={() => format('`')} aria-label="Code">{'</>'}</button>
      <button type="button" onClick={() => format('- ', '')} aria-label="Bullet list">• List</button>
      <span className="markdown-editor__spacer" />
      <button type="button" className={preview ? 'is-active' : ''} onClick={() => setPreview(!preview)}>{preview ? 'Write' : 'Preview'}</button>
    </div>
    {preview ? <MarkdownPreview value={value || 'Nothing to preview yet.'} /> : <textarea ref={area} className="input" aria-label={label} placeholder={placeholder} value={value} onChange={(event) => onChange(event.target.value)} rows={rows} maxLength={10000} />}
    <div className="markdown-editor__hint">Markdown supported · ⌘/Ctrl + Enter to post</div>
  </div>
}

function Thread({ thread, onReply, pending, focus }: {
  thread: DiscussionThread; onReply: (body: string) => void; pending: boolean; focus?: boolean
}) {
  const [reply, setReply] = useState('')
  const [replyOpen, setReplyOpen] = useState(false)
  return (
    <article id={`discussion-${thread.id}`} className={`discussion-thread${focus ? ' discussion-focus' : ''}`}>
      {thread.messages.map((message, index) => (
        <section className={`discussion-post${index > 0 ? ' discussion-post--reply' : ''}`} key={message.id}>
          <header className="discussion-post__meta"><strong>{message.authorName}</strong><time>{new Date(message.createdAt).toLocaleString()}</time></header>
          {index === 0 && <h3 className="discussion-post__title">{thread.title}</h3>}
          <MarkdownPreview value={message.body} />
          <button type="button" className="discussion-reply-trigger" onClick={() => setReplyOpen(true)} aria-label={`Reply to ${thread.title}`} title="Reply"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 8 5 12l5 4v-3c4 0 6 1 8 4-.5-5-3-7-8-7V8Z" /></svg><span>Reply</span></button>
        </section>
      ))}
      {replyOpen && <form className="discussion-reply" onSubmit={(event) => {
        event.preventDefault()
        const body = reply.trim()
        if (body) { onReply(body); setReply(''); setReplyOpen(false) }
      }}>
        <MarkdownEditor value={reply} onChange={setReply} placeholder="Write a reply…" label={`Reply to ${thread.title}`} rows={2} />
        <div className="discussion-reply__actions"><button type="button" className="btn sec sm" onClick={() => { setReplyOpen(false); setReply('') }}>Cancel</button><button className="btn sec sm" disabled={!reply.trim() || pending}>Reply</button></div>
      </form>}
    </article>
  )
}

export default function Discussions() {
  const api = useOutletContext<Api>()
  const [params] = useSearchParams()
  const audience: DiscussionAudience = params.get('audience') === 'team' ? 'team' : 'open'
  const teamAudience = audience === 'team'
  const focusThread = params.get('thread_id')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const threads = useDiscussions(api.slug, audience)
  const create = useCreateDiscussion(api.slug, audience)
  const reply = useReplyDiscussion(api.slug, audience)
  const heading = teamAudience ? 'Private chat with the owning team' : 'Community board'

  if (teamAudience) return <div className="discussion-page discussion-page--team">
    <header className="discussion-heading">
      <div className="discussion-heading__icon" aria-hidden="true">↗</div>
      <div><span className="discussion-heading__eyebrow">PRIVATE CHANNEL</span><h2>{heading}</h2><p>A private conversation between you and the people responsible for this API.</p></div>
    </header>
    <section className="discussion-inbox-link card">
      <span className="discussion-heading__icon" aria-hidden="true">✉</span>
      <div><h3>Your private messages live in the inbox</h3><p>Open Private messages to see and reply to conversations across all your APIs.</p></div>
      <Link className="btn pri" to={focusThread ? `/inbox?thread_id=${focusThread}` : '/inbox'}>Open inbox →</Link>
    </section>
    <nav className="discussion-other" aria-label="Other discussion view"><span>Need help from the community?</span><Link to="?audience=open">Visit the community board →</Link></nav>
  </div>

  return (
    <div className={`discussion-page discussion-page--${audience}`}>
      <header className="discussion-heading">
        <div className="discussion-heading__icon" aria-hidden="true">▤</div>
        <div><span className="discussion-heading__eyebrow">PUBLIC · API COMMUNITY</span><h2>{heading}</h2><p>Ask a question or share knowledge with everyone who uses this API.</p></div>
      </header>
      <nav className="discussion-other" aria-label="Other discussion view"><span>Need a private response?</span><Link to="?audience=team">Chat with the owning team →</Link></nav>
      <section className="discussion-list" aria-label="Community discussions">
        {threads.isPending && <div className="card pad muted">Loading discussions…</div>}
        {threads.isError && <div className="card pad muted">Couldn’t load discussions. Try again in a moment.</div>}
        {threads.data?.length === 0 && <div className="card pad muted">No questions yet. Start the first conversation.</div>}
        {threads.data?.map((thread) => <Thread key={thread.id} thread={thread} pending={reply.isPending} focus={focusThread === thread.id}
          onReply={(text) => reply.mutate({ threadId: thread.id, body: text })} />)}
      </section>
      <form className="card discussion-compose" onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.requestSubmit() } }} onSubmit={(event) => {
        event.preventDefault()
        const cleanTitle = title.trim(), cleanBody = body.trim()
        if (cleanBody) create.mutate({ title: cleanTitle || cleanBody.split('\n')[0].slice(0, 80) || 'New discussion', body: cleanBody }, {
          onSuccess: () => { setTitle(''); setBody('') },
        })
      }}>
        <div className="discussion-compose__intro"><h3>New discussion</h3><span>Visible to everyone who uses this API.</span></div>
        <input className="input" aria-label="Question title (optional)" placeholder="Title (optional)" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
        <MarkdownEditor value={body} onChange={setBody} label="Question details" placeholder="Share details that will help the community answer…" rows={4} />
        <div className="discussion-compose__footer"><span className="muted small">◉ Public to API readers</span><button className="btn pri" disabled={create.isPending || !body.trim()}>{create.isPending ? 'Posting…' : 'Post to board'}</button></div>
      </form>
    </div>
  )
}
