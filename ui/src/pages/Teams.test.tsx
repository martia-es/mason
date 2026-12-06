import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initAuth, useAuth } from '../auth/auth'
import { createMemoryRepository, setRepository } from '../data/repository'
import { prefetchAll, queryClient } from '../data/queries'
import { routes } from '../router'

const BOB = 'bob-sub'
const ROOT = 'root-sub'

async function signInAs(subject: string, isAdmin = false) {
  const me = { subject, name: subject, email: '', is_admin: isAdmin }
  const fetcher = (async () => new Response(JSON.stringify(me), { status: 200 })) as typeof fetch
  await initAuth({ VITE_AUTH: 'oidc' }, fetcher, { pathname: '/', search: '', hash: '' } as Location)
}

async function open() {
  const repo = createMemoryRepository()
  setRepository({
    ...repo,
    async listTeams() {
      return [{ slug: 'sales', name: 'Sales', members: [{ name: 'Bob Dev', subject: BOB, role: 'member' as const }, { name: 'Root Admin', subject: ROOT, role: 'owner' as const }] }]
    },
  })
  await prefetchAll()
  render(<QueryClientProvider client={queryClient}><RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/teams/sales'] })} /></QueryClientProvider>)
  await screen.findByRole('heading', { name: 'Sales' })
}

beforeEach(() => queryClient.clear())
afterEach(async () => { useAuth.setState({ identity: undefined }); await initAuth({}) })

describe('team page', () => {
  it('a plain member can only leave, not manage members', async () => {
    await signInAs(BOB)
    await open()
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Leave' })).toBeTruthy()
  })

  it('an owner manages members', async () => {
    await signInAs(ROOT)
    await open()
    expect(screen.getByRole('button', { name: 'Add member' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
  })
})
