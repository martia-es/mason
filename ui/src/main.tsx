import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import { ThemeProvider } from '@martia_es/react'
import '@martia_es/css/styles.css'
import './styles/mason.css'
import { initAuth } from './auth/auth'
import { prefetchAll, queryClient } from './data/queries'
import { setRepository } from './data/repository'
import { selectRepository } from './data/select'
import { createRouter } from './router'
import { Button } from '@martia_es/react'

const root = createRoot(document.getElementById('root')!)

function SignInError({ message }: { message: string }) {
  return (
    <div className="page" style={{ padding: 56 }}>
      <div className="card martia-card martia-card--flush"><div className="empty martia-empty">
        <h3>Couldn’t sign you in.</h3>
        <p className="muted">{message}</p>
        <Button  onClick={() => window.location.assign('/')}>Try again</Button>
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
        <ThemeProvider theme="mason" style={{ display: 'contents', ['--martia-font' as string]: 'var(--font)' }}>
          <QueryClientProvider client={queryClient}>
            <RouterProvider router={createRouter()} />
          </QueryClientProvider>
        </ThemeProvider>
      </StrictMode>,
    )
  })
  .catch((e) => root.render(<SignInError message={e instanceof Error ? e.message : 'Unknown error.'} />))
