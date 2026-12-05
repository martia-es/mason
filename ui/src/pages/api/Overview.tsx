import { Link, useOutletContext } from 'react-router-dom'
import { StatusChip } from '../../components/ui'
import { useTeams } from '../../data/queries'
import { Markdown } from '../../lib/Markdown'
import { DEPT } from '../../data/seed'
import { shown } from '../../domain/rules'
import type { Api } from '../../domain/types'

export default function Overview() {
  const a = useOutletContext<Api>()
  const teams = useTeams()
  const v = shown(a)
  const base = `/apis/${a.slug}`
  const team = teams.find((item) => item.slug === a.owner)
  const people = team?.members.map((member) => member.name) ?? []

  return (
    <div className="api-overview">
      <div className="lead"><Markdown text={a.desc} /></div>
      <section className="card api-summary" aria-label="API summary">
        <div className="api-summary__metrics">
          <div className="api-summary__item">
            <span className="eyebrow">CURRENT VERSION</span>
            <div className="api-summary__value"><strong className="mono">{v.v}</strong><StatusChip status={v.status} /></div>
          </div>
          <div className="api-summary__item">
            <span className="eyebrow">OPERATIONS</span>
            <strong className="api-summary__number">{a.ops.length}</strong>
          </div>
          <div className="api-summary__item">
            <span className="eyebrow">CONTACT</span>
            <strong className="api-summary__owner">{team?.name ?? DEPT[a.owner] ?? a.owner}</strong>
            {people.length > 0 && <span className="api-summary__people">{people.join(' · ')}</span>}
          </div>
        </div>
        <Link className="btn pri" to={`${base}/docs`}>Explore API docs <span aria-hidden="true">→</span></Link>
      </section>
      <nav className="api-overview__links" aria-label="API contacts and discussions">
        <Link className="contact-card contact-card--private" to={`${base}/discussions?audience=team`}>
          <span className="contact-card__icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 11h8M8 14h5"/></svg></span>
          <span className="contact-card__copy"><span className="contact-card__eyebrow">PRIVATE CHANNEL</span><b>Chat with the owning team</b><small>Start a private conversation with the API contacts.</small></span>
          <span className="contact-card__action">Open chat <span aria-hidden="true">→</span></span>
        </Link>
        <Link className="contact-card contact-card--board" to={`${base}/discussions?audience=open`}>
          <span className="contact-card__tab"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM8 9h8M8 12h8M8 15h5"/></svg> COMMUNITY BOARD</span>
          <span className="contact-card__copy"><b>Open questions</b><small>Post on the board for everyone who uses this API.</small></span>
          <span className="contact-card__arrow" aria-hidden="true">→</span>
        </Link>
      </nav>
    </div>
  )
}
