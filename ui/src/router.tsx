import { Link, Navigate, createBrowserRouter } from 'react-router-dom'
import RouteError from './layout/RouteError'
import AppShell from './layout/AppShell'
import ApiLayout from './layout/ApiLayout'
import Catalog from './pages/Catalog'
import Overview from './pages/api/Overview'
import Versions from './pages/api/Versions'
import Compare from './pages/api/Compare'
import DraftEditor from './pages/api/DraftEditor'
import Dependencies from './pages/api/Dependencies'
import ApiEnvironments from './pages/api/ApiEnvironments'
import Settings from './pages/api/Settings'
import Console from './features/console/Console'
import Environments from './pages/Environments'
import { buttonClass } from '@martia_es/react'

/** Rarely visited screens load on demand, so the first paint stays small. */
const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: async () => ({ Component: (await load()).default }),
})

export const routes = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { path: '/', element: <Navigate to="/catalog" replace /> },
      { path: '/catalog', element: <Catalog /> },
      { path: '/inbox', ...lazyPage(() => import('./pages/Inbox')), handle: { label: 'Private messages' } },
      {
        path: '/apis/:slug',
        element: <ApiLayout />,
        handle: { bleed: true },
        children: [
          { index: true, element: <Overview />, handle: { label: 'Overview' } },
          { path: 'docs', element: <Navigate to="../try" replace /> },
          { path: 'discussions', ...lazyPage(() => import('./pages/api/Discussions')) , handle: { label: 'Discussions' } },
          { path: 'try', element: <Console />, handle: { label: 'Endpoints', raw: true } },
          { path: 'versions', element: <Versions />, handle: { label: 'Versions' } },
          { path: 'versions/:version/edit', ...lazyPage(() => import('./pages/api/UnpublishedEditor')), handle: { label: 'Edit draft' } },
          { path: 'consumer-tests', ...lazyPage(() => import('./pages/api/ConsumerTests')), handle: { label: 'Consumer tests' } },
          { path: 'compare', element: <Compare />, handle: { label: 'Compare' } },
          { path: 'drafts/:id', element: <DraftEditor />, handle: { label: 'Edit contract' } },
          { path: 'dependencies', element: <Dependencies />, handle: { label: 'Dependencies' } },
          { path: 'environments', element: <ApiEnvironments />, handle: { label: 'Environments' } },
          { path: 'settings', element: <Settings />, handle: { label: 'Edit details' } },
        ],
      },
      { path: '/endpoints', element: <Console />, handle: { bleed: true } },
      { path: '/workflows', ...lazyPage(() => import('./pages/Workflows')), handle: { label: 'Workflows' } },
      { path: '/environments', element: <Environments /> },
      { path: '/new', ...lazyPage(() => import('./pages/Create')) },
      { path: '/import', element: <Navigate to="/new" replace /> },
      { path: '/teams', ...lazyPage(() => import('./pages/Teams')) },
      { path: '/teams/:slug', ...lazyPage(() => import('./pages/Teams')) },
      { path: '/migrations', ...lazyPage(() => import('./pages/Migrations')) },
      { path: '/audit', ...lazyPage(() => import('./pages/Audit')) },
      { path: '/me', ...lazyPage(() => import('./pages/Me')) },
      { path: '*', element: <div className="card martia-card martia-card--flush"><div className="empty martia-empty"><h3>Page not found.</h3><Link className={buttonClass({ variant: 'primary' })} to="/catalog">Back to the catalog</Link></div></div> },
    ],
  },
]

export const createRouter = () => createBrowserRouter(routes)
