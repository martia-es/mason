import { Suspense, createContext, useContext, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, Outlet, useMatch, useMatches } from 'react-router-dom'
import { useCurrentUser } from '../auth/useCurrentUser'
import { OverlayHost } from '../components/overlay'
import { Icon, cx } from '../components/ui'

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

const NAV = [
  { to: '/', label: 'Catalog', match: ['/', '/apis/*'], icon: <><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.5" /></> },
  { to: '/endpoints', label: 'Endpoints', icon: <path d="M3 7h12M12 4l3 3-3 3M17 13H5M8 10l-3 3 3 3" /> },
  { to: '/new', label: 'New API', icon: <path d="M10 4v12M4 10h12" /> },
  { to: '/policies', label: 'Policies', icon: <><path d="M4 4h12M4 8h8M4 12h12M4 16h7" /><circle cx="14" cy="8" r="1.5" fill="currentColor" stroke="none" /></> },
  { to: '/environments', label: 'Environments', icon: <path d="M10 3 3 6.5 10 10l7-3.5zM3 10l7 3.5 7-3.5M3 13.5 10 17l7-3.5" /> },
  { to: '/teams', label: 'Teams', icon: <><circle cx="7" cy="7" r="3" /><path d="M2.5 17c.4-2.6 2-4 4.5-4s4.1 1.4 4.5 4M13 5.5a2.5 2.5 0 010 5M14 13c2.1.2 3.3 1.5 3.5 4" /></> },
  { to: '/migrations', label: 'Migrations', icon: <path d="M4 4h12v12H4zM7 8h6M7 12h4M10 1.5v3M7 1.5v3" /> },
  { to: '/audit', label: 'Audit', icon: <path d="M4 5h12M4 10h12M4 15h7" /> },
]

function NavItem({ item }: { item: (typeof NAV)[number] }) {
  // Catalog also owns every page inside an API, so the menu never jumps between tabs.
  const inApi = useMatch('/apis/*')
  const on = item.to === '/' && !!inApi
  return (
    <NavLink to={item.to} end={item.to === '/'} className={({ isActive }) => cx('nav', (isActive || on) && 'on')}>
      {Icon.nav(item.icon)}
      <span className="lbl">{item.label}</span>
    </NavLink>
  )
}

function Foot() {
  const me = useCurrentUser()
  return me.signOut
    ? <div className="foot"><button className="btn sec sm" onClick={me.signOut}>Sign out</button></div>
    : <div className="foot">Local mode · no sign-in</div>
}

function Profile() {
  const me = useCurrentUser()
  return <Link className="profile" to="/me"><span className="av">{me.initials}</span><span>{me.name}</span></Link>
}

export default function AppShell() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const bleed = useMatches().some((m) => (m.handle as { bleed?: boolean } | undefined)?.bleed)
  return (
    <CrumbSlot.Provider value={slot}>
      <div className="app">
        <aside className="side">
          <Link className="brand" to="/"><img src="/logo.png" alt="" /><span>Mason</span></Link>
          {NAV.map((n) => <NavItem key={n.to} item={n} />)}
          <Foot />
        </aside>
        <div className="main">
          <header className="top">
            <div className="crumb" ref={setSlot} />
            <Profile />
          </header>
          <div className={cx('content', bleed && 'bleed')} id="content">
            <Suspense fallback={<div className="page"><div className="muted">Loading…</div></div>}>
              {bleed ? <Outlet /> : <div className="page"><Outlet /></div>}
            </Suspense>
          </div>
        </div>
      </div>
      <OverlayHost />
    </CrumbSlot.Provider>
  )
}
