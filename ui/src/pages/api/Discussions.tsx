import { useState, type KeyboardEvent } from 'react'
import { Link, useOutletContext, useSearchParams } from 'react-router-dom'
import { useCreateDiscussion, useDiscussions, useReplyDiscussion } from '../../data/queries'
import type { Api, DiscussionThread } from '../../domain/types'
import { MarkdownEditor } from '../../components/MarkdownEditor'
import { Markdown } from '../../lib/Markdown'
import { Button } from '@martia_es/react'

function MarkdownPreview({ value }: { value: string }) {
  return <div className="markdown-preview"><Markdown text={value} /></div>
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'
const avatarTone = (name: string) => [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4

function Avatar({ name, small }: { name: string; small?: boolean }) {
  return <span className={`board-avatar board-avatar--${avatarTone(name)}${small ? ' board-avatar--sm' : ''}`} aria-hidden="true">{initials(name)}</span>
}

function timeAgo(iso: string) {
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  return 'just now'
}

const ReplyIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
const CommentIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
const LockIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>

function Post({ authorName, createdAt, title, body, small }: { authorName: string; createdAt: string; title?: string; body: string; small?: boolean }) {
  return <section className="board-post">
    <Avatar name={authorName} small={small} />
    <div className="board-post__main">
      <header className="board-post__meta"><strong>{authorName}</strong><time dateTime={createdAt} title={new Date(createdAt).toLocaleString()}>{timeAgo(createdAt)}</time></header>
      {title && <h3 className="board-post__title">{title}</h3>}
      <MarkdownPreview value={body} />
    </div>
  </section>
}

function Thread({ thread, onReply, pending, focus }: {
  thread: DiscussionThread; onReply: (body: string) => void; pending: boolean; focus?: boolean
}) {
  const [reply, setReply] = useState('')
  const [replyOpen, setReplyOpen] = useState(false)
  const [first, ...replies] = thread.messages
  if (!first) return null
  const showBody = first.body.trim() !== thread.title.trim()
  return (
    <article id={`discussion-${thread.id}`} className={`board-thread${focus ? ' is-focus' : ''}`}>
      <Post authorName={first.authorName} createdAt={first.createdAt} title={thread.title} body={showBody ? first.body : ''} />
      <div className="board-thread__actions">
        <span className="board-chip"><CommentIcon />{replies.length} {replies.length === 1 ? 'reply' : 'replies'}</span>
        {!replyOpen && <button type="button" className="board-reply-btn" onClick={() => setReplyOpen(true)} aria-label={`Reply to ${thread.title}`}><ReplyIcon />Reply</button>}
      </div>
      {replies.length > 0 && <div className="board-replies">
        {replies.map((message) => <Post key={message.id} authorName={message.authorName} createdAt={message.createdAt} body={message.body} small />)}
      </div>}
      {replyOpen && <form className="board-reply-form" onKeyDown={submitOnModEnter} onSubmit={(event) => {
        event.preventDefault()
        const body = reply.trim()
        if (body) { onReply(body); setReply(''); setReplyOpen(false) }
      }}>
        <MarkdownEditor value={reply} onChange={setReply} placeholder="Write a reply…" label={`Reply to ${thread.title}`} rows={3} hint="Markdown supported · ⌘/Ctrl + Enter to post" />
        <div className="board-reply-form__actions"><Button type="button" variant="ghost" size="sm" onClick={() => { setReplyOpen(false); setReply('') }}>Cancel</Button><Button size="sm" type="submit" disabled={!reply.trim() || pending}>Reply</Button></div>
      </form>}
    </article>
  )
}

function submitOnModEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.requestSubmit() }
}

export default function Discussions() {
  const api = useOutletContext<Api>()
  const [params] = useSearchParams()
  const focusThread = params.get('thread_id')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [composeOpen, setComposeOpen] = useState(false)
  const threads = useDiscussions(api.slug, 'open')
  const create = useCreateDiscussion(api.slug, 'open')
  const reply = useReplyDiscussion(api.slug, 'open')

  const count = threads.data?.length ?? 0
  return (
    <div className="board">
      <header className="board__head">
        <div><h2>Community board</h2><p>Ask a question or share knowledge with everyone who uses this API.</p></div>
        {!composeOpen && <Button type="button"  onClick={() => setComposeOpen(true)}>+ New discussion</Button>}
      </header>
      <aside className="board__private"><LockIcon /><span>Need a private answer from the owners?</span><Link to={`/inbox?api=${api.slug}`}>Chat with the owning team →</Link></aside>
      {composeOpen && <form className="board-compose" onKeyDown={submitOnModEnter} onSubmit={(event) => {
        event.preventDefault()
        const cleanTitle = title.trim(), cleanBody = body.trim()
        if (cleanBody) create.mutate({ title: cleanTitle || cleanBody.split('\n')[0].slice(0, 80) || 'New discussion', body: cleanBody }, {
          onSuccess: () => { setTitle(''); setBody(''); setComposeOpen(false) },
        })
      }}>
        <div className="board-compose__head"><h3>New discussion</h3><span>Visible to everyone who uses this API</span></div>
        <input className="martia-input" aria-label="Question title (optional)" placeholder="Title (optional)" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} autoFocus />
        <MarkdownEditor value={body} onChange={setBody} label="Question details" placeholder="Share details that will help the community answer…" rows={4} hint="Markdown supported · ⌘/Ctrl + Enter to post" />
        <div className="board-compose__footer"><Button type="button" variant="ghost" onClick={() => setComposeOpen(false)}>Cancel</Button><Button type="submit" disabled={create.isPending || !body.trim()}>{create.isPending ? 'Posting…' : 'Post to board'}</Button></div>
      </form>}
      {count > 0 && <div className="board__count">{count} {count === 1 ? 'discussion' : 'discussions'}</div>}
      <section className="board__list" aria-label="Community discussions">
        {threads.isPending && <div className="board__empty">Loading discussions…</div>}
        {threads.isError && <div className="board__empty">Couldn’t load discussions. Try again in a moment.</div>}
        {threads.data?.length === 0 && <div className="board__empty"><strong>No discussions yet</strong><span>Be the first to ask a question about this API.</span></div>}
        {threads.data?.map((thread) => <Thread key={thread.id} thread={thread} pending={reply.isPending} focus={focusThread === thread.id}
          onReply={(text) => reply.mutate({ threadId: thread.id, body: text })} />)}
      </section>
    </div>
  )
}
