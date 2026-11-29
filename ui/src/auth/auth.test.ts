import { describe, expect, it } from 'vitest'
import { identityFrom, readConfig, syncAdmin, useAuth } from './auth'
import { initialsOf } from './useCurrentUser'

const on = { VITE_AUTH: 'oidc' }
const profile = (p: Record<string, unknown>) => ({ profile: { sub: 'u1', iss: '', aud: '', exp: 0, iat: 0, ...p } }) as Parameters<typeof identityFrom>[0]

describe('auth config', () => {
  it('is off unless VITE_AUTH=oidc', () => {
    expect(readConfig({})).toBeUndefined()
    expect(readConfig({ VITE_AUTH: 'off', VITE_OIDC_AUTHORITY: 'x' })).toBeUndefined()
  })

  it('keycloak (the default) needs an authority and defaults the client', () => {
    expect(() => readConfig(on)).toThrow(/VITE_OIDC_AUTHORITY/)
    expect(readConfig({ ...on, VITE_OIDC_AUTHORITY: 'http://idp/realms/mason' })).toMatchObject({
      provider: 'keycloak', authority: 'http://idp/realms/mason', clientId: 'mason-portal', token: 'access', scope: 'openid profile email',
    })
  })

  it('entra derives its authority from the tenant and asks for the API scope and a refresh token', () => {
    const env = { ...on, VITE_OIDC_PROVIDER: 'entra', VITE_OIDC_CLIENT_ID: 'cid', VITE_OIDC_TENANT: 't-1', VITE_OIDC_API_SCOPE: 'api://cid/access_as_user' }
    expect(readConfig(env)).toMatchObject({
      authority: 'https://login.microsoftonline.com/t-1/v2.0', token: 'access',
      scope: 'openid profile email offline_access api://cid/access_as_user',
    })
    expect(() => readConfig({ ...env, VITE_OIDC_API_SCOPE: '' })).toThrow(/VITE_OIDC_API_SCOPE/)
    expect(() => readConfig({ ...env, VITE_OIDC_TENANT: '' })).toThrow(/VITE_OIDC_TENANT/)
  })

  it('okta needs its authorization server and a client id', () => {
    expect(() => readConfig({ ...on, VITE_OIDC_PROVIDER: 'okta', VITE_OIDC_CLIENT_ID: 'c' })).toThrow(/VITE_OIDC_AUTHORITY/)
    expect(() => readConfig({ ...on, VITE_OIDC_PROVIDER: 'okta', VITE_OIDC_AUTHORITY: 'https://a.okta.com/oauth2/default' })).toThrow(/VITE_OIDC_CLIENT_ID/)
  })

  it('google sends the ID token, since it issues no JWT access token', () => {
    expect(readConfig({ ...on, VITE_OIDC_PROVIDER: 'google', VITE_OIDC_CLIENT_ID: 'g.apps.googleusercontent.com', VITE_OIDC_CLIENT_SECRET: 's' })).toMatchObject({
      authority: 'https://accounts.google.com', token: 'id', clientSecret: 's', extraQuery: { access_type: 'offline' },
    })
  })

  it('rejects an unknown provider and lets the scope be overridden', () => {
    expect(() => readConfig({ ...on, VITE_OIDC_PROVIDER: 'auth1' })).toThrow(/VITE_OIDC_PROVIDER/)
    expect(readConfig({ ...on, VITE_OIDC_AUTHORITY: 'x', VITE_OIDC_SCOPE: 'openid' })?.scope).toBe('openid')
  })
})

describe('identity', () => {
  it('prefers the display name and falls back to an address-shaped username', () => {
    expect(identityFrom(profile({ name: 'Root Admin', email: 'root@example.com' }))).toEqual({ subject: 'u1', name: 'Root Admin', email: 'root@example.com', admin: false })
    expect(identityFrom(profile({ preferred_username: 'ana@corp.com' }))).toMatchObject({ name: 'ana@corp.com', email: 'ana@corp.com' })
    expect(identityFrom(profile({ preferred_username: 'alice' }))).toMatchObject({ name: 'alice', email: '' })
    expect(identityFrom(profile({})).name).toBe('u1')
  })

  it('builds initials', () => {
    expect(initialsOf('Alice Dev')).toBe('AD')
    expect(initialsOf('root')).toBe('R')
    expect(initialsOf('')).toBe('?')
  })
})

describe('admin flag comes from the service', () => {
  const me = (body: unknown, ok = true): typeof fetch => async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })

  it('does nothing without a session token', async () => {
    useAuth.setState({ identity: { subject: 'u1', name: 'A', email: '', admin: false } })
    await syncAdmin('/api', me({ is_admin: true }))
    expect(useAuth.getState().identity?.admin).toBe(false)
  })

  it('marks admins with the service answer and sends the bearer', async () => {
    useAuth.setState({ identity: { subject: 'u1', name: 'A', email: '', admin: false } })
    let sent = ''
    await syncAdmin('/api', async (url, init) => { sent = `${url} ${(init?.headers as Record<string, string>).Authorization}`; return new Response(JSON.stringify({ is_admin: true })) }, 'tok')
    expect(sent).toBe('/api/me Bearer tok')
    expect(useAuth.getState().identity?.admin).toBe(true)
  })

  it('leaves the user as a regular one when the service fails or answers oddly', async () => {
    useAuth.setState({ identity: { subject: 'u1', name: 'A', email: '', admin: false } })
    await syncAdmin('/api', me({}, false), 'tok')
    await syncAdmin('/api', me({ is_admin: 'yes' }), 'tok')
    await syncAdmin('/api', async () => { throw new TypeError('down') }, 'tok')
    expect(useAuth.getState().identity?.admin).toBe(false)
  })
})
