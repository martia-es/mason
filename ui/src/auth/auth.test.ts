import { afterEach, describe, expect, it, vi } from 'vitest'
import { authEnabled, identityFrom, initAuth, loginUrl, logout, useAuth } from './auth'
import { initialsOf } from './useCurrentUser'

const on = { VITE_AUTH: 'oidc' }
const at = (search = '', pathname = '/apis/orders') => ({ pathname, search, hash: '', assign: vi.fn() }) as unknown as Location & { assign: ReturnType<typeof vi.fn> }
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })

afterEach(() => useAuth.setState({ identity: undefined }))

describe('initAuth (Backend for Frontend)', () => {
  it('is off unless VITE_AUTH=oidc, and then asks nothing', async () => {
    const fetcher = vi.fn()
    await expect(initAuth({}, fetcher)).resolves.toBe('ready')
    expect(authEnabled()).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('reads who we are from the service, admin flag included', async () => {
    await expect(initAuth(on, json(200, { subject: 'u1', name: 'Root', email: 'r@x.com', is_admin: true }), at())).resolves.toBe('ready')
    expect(useAuth.getState().identity).toEqual({ subject: 'u1', name: 'Root', email: 'r@x.com', admin: true })
  })

  it('without a session sends the browser to the service login, coming back to the same page', async () => {
    const loc = at('?tab=docs')
    await expect(initAuth(on, json(401, { detail: 'Sign-in required' }), loc)).resolves.toBe('redirecting')
    expect(loc.assign).toHaveBeenCalledWith('/api/auth/login?return_to=%2Fapis%2Forders%3Ftab%3Ddocs')
  })

  it('shows why a sign-in failed instead of looping back to the identity provider', async () => {
    const fetcher = vi.fn()
    await expect(initAuth(on, fetcher, at('?auth_error=sign_in_failed', '/'))).rejects.toThrow(/could not be verified/)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('reports a service that is down or broken', async () => {
    await expect(initAuth(on, async () => { throw new TypeError('down') }, at())).rejects.toThrow(/reach the catalog/)
    await expect(initAuth(on, json(500, {}), at())).rejects.toThrow(/500/)
  })
})

describe('logout', () => {
  it('ends the session with the CSRF header and follows the identity provider logout', async () => {
    let init: RequestInit | undefined
    const loc = { assign: vi.fn(), origin: 'http://localhost:5173' }
    await logout(async (_u, i) => { init = i; return new Response(JSON.stringify({ logout_url: 'https://idp/logout' })) }, loc)
    expect(init?.method).toBe('POST')
    expect((init?.headers as Record<string, string>)['X-Mason-CSRF']).toBe('1')
    expect(loc.assign).toHaveBeenCalledWith('https://idp/logout')
  })

  it('goes home when the provider has no logout page or the call fails', async () => {
    const loc = { assign: vi.fn(), origin: 'http://localhost:5173' }
    await logout(json(200, { logout_url: null }), loc)
    await logout(async () => { throw new TypeError('down') }, loc)
    expect(loc.assign.mock.calls).toEqual([['http://localhost:5173/'], ['http://localhost:5173/']])
  })
})

describe('identity', () => {
  it('falls back to the email, then the subject, for the display name', () => {
    expect(identityFrom({ subject: 'u1', name: 'Alice Dev', email: 'a@x.com' })).toEqual({ subject: 'u1', name: 'Alice Dev', email: 'a@x.com', admin: false })
    expect(identityFrom({ subject: 'u1', email: 'a@x.com' }).name).toBe('a@x.com')
    expect(identityFrom({ subject: 'u1' }).name).toBe('u1')
    expect(identityFrom({ subject: 'u1', is_admin: 'yes' as unknown as boolean }).admin).toBe(false)
  })

  it('builds initials', () => {
    expect(initialsOf('Alice Dev')).toBe('AD')
    expect(initialsOf('root')).toBe('R')
    expect(initialsOf('')).toBe('?')
  })

  it('builds the login URL under the API base', () => {
    expect(loginUrl('/x?y=1', '/api')).toBe('/api/auth/login?return_to=%2Fx%3Fy%3D1')
  })
})
