import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import './styles/mason.css'
import { initAuth, login } from './auth/auth'
import { prefetchAll, queryClient } from './data/queries'
import { setRepository } from './data/repository'
import { selectRepository } from './data/select'
import { createRouter } from './router'

const root = createRoot(document.getElementById('root')!)

function SignInError({ message }: { message: string }) {
  return (
    <div className="page" style={{ padding: 56 }}>
      <div className="card"><div className="empty">
        <h3>Couldn’t sign you in.</h3>
        <p className="muted">{message}</p>
        <button className="btn pri" onClick={() => { window.history.replaceState(null, '', '/'); void login('/') }}>Try again</button>
      </div></div>
    </div>
  )
}

setRepository(selectRepository())

// Sign in first (no-op without VITE_AUTH=oidc), then warm the cache so the first screen is already populated.
initAuth()
  .then(async (state) => {
    if (state === 'redirecting') return
    await prefetchAll()
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={createRouter()} />
        </QueryClientProvider>
      </StrictMode>,
    )
  })
  .catch((e) => root.render(<SignInError message={e instanceof Error ? e.message : 'Unknown error.'} />))
