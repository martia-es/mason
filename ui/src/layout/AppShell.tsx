import { Fragment, Suspense, createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, Outlet, useLocation, useMatch, useMatches, useNavigate, type LinkProps } from 'react-router-dom'
import { Sidebar, SidebarGroup, SidebarItem } from '@martia_es/react'
import { useCurrentUser } from '../auth/useCurrentUser'
import { OverlayHost } from '../components/overlay'
import { Icon, cx } from '../components/ui'
import { useAttention } from '../data/attention'
import { useMarkNotificationRead, useNotifications } from '../data/queries'

const CrumbSlot = createContext<HTMLElement | null>(null)

/** Renders breadcrumbs into the top bar. The last item is the current page. */
export function Crumb({ items }: { items: { to?: string; label: ReactNode }[] }) {
  const slot = useContext(CrumbSlot)
  if (!slot) return null
  return createPortal(
    items.map((it, i) => {
      const last = i === items.length - 1
      return (
        <span key={i} style={{ display: 'contents' }}>
          {i > 0 && <i>/</i>}
          {last || !it.to ? <b>{it.label}</b> : <Link to={it.to}>{it.label}</Link>}
        </span>
      )
    }),
    slot,
  )
}

type NavEntry = { to: string; label: string; end?: boolean; match?: string[]; icon: ReactNode }
type NavGroup = { title?: string; items: NavEntry[] }

/** Navigation by task: find and try APIs, build them, talk about them, run the platform. */
const NAV: NavGroup[] = [
  { title: 'Discover', items: [
    { to: '/catalog', label: 'Catalog', match: ['/catalog', '/apis/*', '/workflows'], icon: <><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.5" /></> },
  ] },
  { title: 'Build', items: [
    { to: '/new', label: 'New API', icon: <path d="M10 4v12M4 10h12" /> },
    { to: '/migrations', label: 'Migrations', icon: <path d="M4 4h12v12H4zM7 8h6M7 12h4M10 1.5v3M7 1.5v3" /> },
  ] },
  { title: 'Communication', items: [
    { to: '/inbox', label: 'Inbox', icon: <><path d="M3 5h14v11H8l-5 3z" /><path d="M7 9h6M7 12h4" /></> },
  ] },
  { title: 'Administration', items: [
    { to: '/teams', label: 'Teams', icon: <><circle cx="7" cy="7" r="3" /><path d="M2.5 17c.4-2.6 2-4 4.5-4s4.1 1.4 4.5 4M13 5.5a2.5 2.5 0 010 5M14 13c2.1.2 3.3 1.5 3.5 4" /></> },
    { to: '/environments', label: 'Environments', icon: <path d="M10 3 3 6.5 10 10l7-3.5zM3 10l7 3.5 7-3.5M3 13.5 10 17l7-3.5" /> },
    { to: '/audit', label: 'Audit', icon: <path d="M4 5h12M4 10h12M4 15h7" /> },
  ] },
]

/** Router link that is "current" when its route matches or when the page belongs to it (`extra`). */
function NavAnchor({ end, extra, ...rest }: LinkProps & { end?: boolean; extra?: boolean }) {
  const match = useMatch({ path: String(rest.to), end: !!end })
  return <Link {...rest} aria-current={match || extra ? 'page' : undefined} />
}

function NavItem({ item }: { item: NavEntry }) {
  // Catalog also owns every page inside an API and the workflows, so the menu never jumps.
  const { pathname } = useLocation()
  const extra = (item.match ?? []).some((m) => m.endsWith('/*') ? pathname.startsWith(m.slice(0, -1)) : pathname === m)
  return <SidebarItem as={NavAnchor} linkProps={{ to: item.to, end: item.end, extra }} label={item.label} icon={Icon.nav(item.icon)} />
}

function CollapseButton({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <button className="collapse" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
      {Icon.nav(collapsed ? <path d="M8 5l5 5-5 5" /> : <path d="M12 5l-5 5 5 5" />)}
      <span className="lbl">Collapse</span>
    </button>
  )
}

function Profile() {
  const me = useCurrentUser()
  return <Link className="profile" to="/me"><span className="av">{me.initials}</span><span>{me.name}</span></Link>
}

function NotificationBell() {
  const [open, setOpen] = useState(false)
  const inbox = useNotifications()
  const markRead = useMarkNotificationRead()
  const navigate = useNavigate()
  const tasks = useAttention()
  const unread = (inbox.data?.unreadCount ?? 0) + tasks.length
  return (
    <div className="notification-bell">
      <button className="notification-bell__trigger" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
        {unread > 0 && <span className="notification-bell__count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && <section className="notification-popover" aria-label="Notifications">
        <header><b>Notifications</b>{unread > 0 && <span>{unread} unread</span>}</header>
        {inbox.isPending && <p className="notification-empty">Loading notifications…</p>}
        {inbox.isError && <p className="notification-empty">Notifications are unavailable right now.</p>}
        {inbox.data?.items.length === 0 && tasks.length === 0 && <p className="notification-empty">You’re all caught up.</p>}
        {tasks.length > 0 && <div className="notification-list">
          {tasks.map((t) => <button key={t.key} className="notification-item unread" onClick={() => { setOpen(false); navigate(t.to) }}>
            <span className="notification-item__dot" />
            <span className="notification-item__copy"><b>{t.title}</b><small>{t.kind} · {t.meta}</small></span>
          </button>)}
        </div>}
        {inbox.data && inbox.data.items.length > 0 && <div className="notification-list">
          {inbox.data.items.map((item) => <button key={item.id} className={cx('notification-item', !item.readAt && 'unread')}
            onClick={() => {
              if (!item.readAt) markRead.mutate(item.id)
              setOpen(false)
              navigate(item.kind === 'consumer_test'
                ? `/apis/${item.apiSlug}/consumer-tests?filter=pending`
                : item.audience === 'team' ? `/inbox?thread_id=${item.threadId}` : `/apis/${item.apiSlug}/discussions?thread_id=${item.threadId}`)
            }}>
            <span className="notification-item__dot" />
            <span className="notification-item__copy"><b>{item.title}</b><small>{item.actor} · {item.body}</small><time>{new Date(item.createdAt).toLocaleString()}</time></span>
          </button>)}
        </div>}
      </section>}
    </div>
  )
}

export default function AppShell() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('mason.side') === '1' } catch { return false }
  })
  const toggle = () => setCollapsed((c) => {
    try { localStorage.setItem('mason.side', c ? '0' : '1') } catch { /* ignore */ }
    return !c
  })
  const bleed = useMatches().some((m) => (m.handle as { bleed?: boolean } | undefined)?.bleed)
  const isWorkflow = !!useMatch('/workflows')
  return (
    <CrumbSlot.Provider value={slot}>
      <div className="app">
        <Sidebar brand="Mason" logo={<Link to="/catalog" aria-label="Mason catalog"><img src="/logo.png" alt="" /></Link>} soft rail collapsed={collapsed} aria-label="Main navigation" footer={<CollapseButton collapsed={collapsed} onToggle={toggle} />}>
          {NAV.map((g, i) => (
            <Fragment key={i}>
              {g.title && <SidebarGroup label={g.title} />}
              {g.items.map((n) => <NavItem key={n.to} item={n} />)}
            </Fragment>
          ))}
        </Sidebar>
        <div className="main">
          <header className="top">
            <div className="crumb" ref={setSlot} />
            <div className="top__account">
              <NotificationBell />
              <Profile />
            </div>
          </header>
          <div className={cx('content', bleed && 'bleed', isWorkflow && 'workflow-content')} id="content">
            <Suspense fallback={<div className="page"><div className="muted">Loading…</div></div>}>
              {bleed || isWorkflow ? <Outlet /> : <div className="page"><Outlet /></div>}
            </Suspense>
          </div>
        </div>
      </div>
      <OverlayHost />
    </CrumbSlot.Provider>
  )
}
