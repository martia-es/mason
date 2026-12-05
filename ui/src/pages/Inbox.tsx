import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQueries } from '@tanstack/react-query'
import { useCurrentUser } from '../auth/useCurrentUser'
import { Empty } from '../components/ui'
import { qkDiscussions, useApis, useReplyDiscussion } from '../data/queries'
import { repo } from '../data/repository'
import type { DiscussionThread } from '../domain/types'

type PrivateThread = DiscussionThread & { apiName: string }

export default function Inbox() {
  const apis = useApis()
  const me = useCurrentUser()
  const [filter, setFilter] = useState<'all' | 'pending'>('all')
  const [params, setParams] = useSearchParams()
  const queries = useQueries({ queries: apis.map((api) => ({
    queryKey: qkDiscussions(api.slug, 'team'),
    queryFn: () => repo().listDiscussions(api.slug, 'team'),
  })) })
  const threads = useMemo(() => apis.flatMap((api, index) =>
    (queries[index]?.data ?? []).map((thread) => ({ ...thread, apiName: api.name }))), [apis, queries])
  const pending = (thread: PrivateThread) => {
    const last = thread.messages.at(-1)
    return !!last && (me.subject ? last.author !== me.subject : last.authorName !== me.name)
  }
  const visible = threads.filter((thread) => filter === 'all' || pending(thread))
    .sort((a, b) => new Date(b.messages.at(-1)?.createdAt ?? b.createdAt).getTime() - new Date(a.messages.at(-1)?.createdAt ?? a.createdAt).getTime())
  const loading = queries.some((query) => query.isPending)
  const failed = queries.some((query) => query.isError)
  const selectedId = params.get('thread_id')
  const selected = threads.find((thread) => thread.id === selectedId) ?? visible[0]
  const sendReply = useReplyDiscussion(selected?.apiSlug ?? '', 'team')

  return <section className="inbox-page">
    <header className="inbox-heading"><span className="inbox-heading__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 5h18v14H8l-5 3z"/><path d="M7 10h10M7 14h7"/></svg></span><div><span className="eyebrow">PRIVATE MESSAGES</span><h1>Inbox</h1><p>Conversations with API owning teams, across your APIs.</p></div></header>
    <nav className="inbox-filters" aria-label="Message filters">
      <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All messages <span>{threads.length}</span></button>
      <button className={filter === 'pending' ? 'on' : ''} onClick={() => setFilter('pending')}>Needs my reply <span>{threads.filter(pending).length}</span></button>
    </nav>
    {failed && <div className="card pad muted">Some conversations could not be loaded. Try again in a moment.</div>}
    {loading && <div className="card pad muted">Loading private conversations…</div>}
    {!loading && !failed && visible.length === 0 && <div className="card"><Empty>{filter === 'pending' ? 'Nothing is waiting for your reply.' : 'No private messages yet. Start a conversation from an API overview.'}</Empty></div>}
    <div className="inbox-list">{visible.map((thread) => {
      const last = thread.messages.at(-1)!
      const needsReply = pending(thread)
      return <button className={`inbox-thread${selected?.id === thread.id ? ' is-selected' : ''}`} key={thread.id} type="button" onClick={() => setParams({ thread_id: thread.id })}>
        <span className={`inbox-thread__status${needsReply ? ' pending' : ''}`} aria-label={needsReply ? 'Needs your reply' : 'Waiting for response'} />
        <span className="inbox-thread__main"><span className="inbox-thread__meta"><b>{thread.apiName}</b><span>{needsReply ? 'Needs your reply' : 'Waiting for response'}</span></span><strong>{thread.title}</strong><small>{last.authorName}: {last.body}</small></span>
        <time>{new Date(last.createdAt).toLocaleDateString()}</time><span className="inbox-thread__arrow" aria-hidden="true">→</span>
      </button>
    })}</div>
    <section className="inbox-chat" aria-label="Private conversation">
      {selected ? <>
        <header className="inbox-chat__header"><button className="inbox-chat__back" type="button" onClick={() => setParams({})}>‹ <span>Inbox</span></button><span className="discussion-list__avatar">{selected.createdByName.slice(0, 1).toUpperCase()}</span><div><strong>{selected.title}</strong><small>{selected.apiName} · {selected.createdByName}</small></div></header>
        <div className="inbox-chat__messages">{selected.messages.map((message) => <article className={`discussion-message${me.subject ? message.author === me.subject ? ' is-mine' : '' : message.authorName === me.name ? ' is-mine' : ''}`} key={message.id}><div className="discussion-message__meta"><strong>{message.authorName}</strong><time>{new Date(message.createdAt).toLocaleString()}</time></div><p>{message.body}</p></article>)}</div>
        <form className="inbox-chat__reply" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const data = new FormData(form); const text = String(data.get('reply') ?? '').trim(); if (text) sendReply.mutate({ threadId: selected.id, body: text }, { onSuccess: () => { form.reset(); queries.forEach((query) => { void query.refetch() }) } }) }}>
          <textarea name="reply" rows={2} placeholder="Write a reply…" aria-label={`Reply to ${selected.title}`} maxLength={10000} required onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }}/><button className="btn pri" type="submit" disabled={sendReply.isPending}>Reply</button>
        </form>
      </> : <div className="inbox-chat__empty"><span>✉</span><strong>Select a conversation</strong><p>Your private messages will appear here.</p></div>}
    </section>
  </section>
}
