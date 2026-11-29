import { Link, Navigate, createBrowserRouter, useRouteError } from 'react-router-dom'
import AppShell from './layout/AppShell'
import ApiLayout from './layout/ApiLayout'
import Catalog from './pages/Catalog'
import Overview from './pages/api/Overview'
import Docs from './pages/api/Docs'
import Versions from './pages/api/Versions'
import Compare from './pages/api/Compare'
import Dependencies from './pages/api/Dependencies'
import ApiEnvironments from './pages/api/ApiEnvironments'
import Settings from './pages/api/Settings'
import Console from './features/console/Console'
import Environments from './pages/Environments'

/** Rarely visited screens load on demand, so the first paint stays small. */
const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: async () => ({ Component: (await load()).default }),
})

function RouteError() {
  const e = useRouteError()
  return (
    <div className="page" style={{ padding: 56 }}>
      <div className="card"><div className="empty">
        <h3>Something went wrong.</h3>
        <p className="muted">{e instanceof Error ? e.message : 'Unknown error.'}</p>
        <Link className="btn pri" to="/">Back to the catalog</Link>
      </div></div>
    </div>
  )
}

export const routes = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Catalog /> },
      {
        path: '/apis/:slug',
        element: <ApiLayout />,
        handle: { bleed: true },
        children: [
          { index: true, element: <Overview />, handle: { label: 'Overview' } },
          { path: 'docs', element: <Docs />, handle: { label: 'Docs' } },
          { path: 'try', element: <Console />, handle: { label: 'Try API', raw: true } },
          { path: 'versions', element: <Versions />, handle: { label: 'Versions' } },
          { path: 'compare', element: <Compare />, handle: { label: 'Compare' } },
          { path: 'dependencies', element: <Dependencies />, handle: { label: 'Dependencies' } },
          { path: 'environments', element: <ApiEnvironments />, handle: { label: 'Environments' } },
          { path: 'settings', element: <Settings />, handle: { label: 'Edit details' } },
        ],
      },
      { path: '/endpoints', element: <Console />, handle: { bleed: true } },
      { path: '/environments', element: <Environments /> },
      { path: '/new', ...lazyPage(() => import('./pages/Create')) },
      { path: '/import', element: <Navigate to="/new" replace /> },
      { path: '/policies', ...lazyPage(() => import('./pages/Policies')) },
      { path: '/teams', ...lazyPage(() => import('./pages/Teams')) },
      { path: '/teams/:slug', ...lazyPage(() => import('./pages/Teams')) },
      { path: '/migrations', ...lazyPage(() => import('./pages/Migrations')) },
      { path: '/audit', ...lazyPage(() => import('./pages/Audit')) },
      { path: '/me', ...lazyPage(() => import('./pages/Me')) },
      { path: '*', element: <div className="card"><div className="empty"><h3>Page not found.</h3><Link className="btn pri" to="/">Back to the catalog</Link></div></div> },
    ],
  },
]

export const createRouter = () => createBrowserRouter(routes)
