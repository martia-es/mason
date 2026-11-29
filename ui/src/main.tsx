import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import './styles/mason.css'
import { prefetchAll, queryClient } from './data/queries'
import { setRepository } from './data/repository'
import { selectRepository } from './data/select'
import { createRouter } from './router'

setRepository(selectRepository())

// Warm the cache first so the very first screen is already populated.
prefetchAll().finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={createRouter()} />
      </QueryClientProvider>
    </StrictMode>,
  )
})
