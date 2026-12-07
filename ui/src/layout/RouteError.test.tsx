import { render, screen } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../data/http/client'
import RouteError from './RouteError'

function failWith(error: Error) {
  const router = createMemoryRouter([{ path: '/', element: <p>never</p>, loader: () => { throw error }, errorElement: <RouteError /> }])
  render(<RouterProvider router={router} />)
}

describe('route errors', () => {
  it('a rejected session says so and does not offer to sign in when sign-in is off', async () => {
    failWith(new ApiError('Invalid token', 401))
    expect(await screen.findByText('Oops, your session expired')).toBeInTheDocument()
    expect(screen.getByText('Invalid token')).toBeInTheDocument()
    expect(screen.getByText(/VITE_AUTH=oidc/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to the catalog' })).toBeInTheDocument()
  })

  it('any other failure keeps the generic message', async () => {
    failWith(new ApiError('Boom', 500))
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument()
    expect(screen.queryByText(/VITE_AUTH/)).toBeNull()
  })
})
