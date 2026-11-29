import { describe, expect, it } from 'vitest'
import { claimAt, decodeJwt, identityFrom, readConfig } from './auth'
import { initialsOf } from './useCurrentUser'

const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}.s`
const cfg = { adminRole: 'mason-admin', rolesClaim: 'realm_access.roles' }
const user = (roles: string[], profile: Record<string, unknown> = {}) =>
  ({ access_token: jwt({ realm_access: { roles } }), profile: { sub: 'u1', iss: '', aud: '', exp: 0, iat: 0, ...profile } }) as Parameters<typeof identityFrom>[0]

describe('auth config', () => {
  it('is off unless VITE_AUTH=oidc', () => {
    expect(readConfig({})).toBeUndefined()
    expect(readConfig({ VITE_AUTH: 'off', VITE_OIDC_AUTHORITY: 'x' })).toBeUndefined()
  })
  it('needs an authority, and defaults the rest', () => {
    expect(() => readConfig({ VITE_AUTH: 'oidc' })).toThrow(/VITE_OIDC_AUTHORITY/)
    expect(readConfig({ VITE_AUTH: 'oidc', VITE_OIDC_AUTHORITY: 'http://idp/realms/mason' })).toEqual({
      authority: 'http://idp/realms/mason', clientId: 'mason-portal', adminRole: 'mason-admin', rolesClaim: 'realm_access.roles',
    })
  })
})

describe('identity from the token', () => {
  it('reads dotted claim paths and tolerates garbage tokens', () => {
    expect(claimAt({ a: { b: ['x'] } }, 'a.b')).toEqual(['x'])
    expect(claimAt({ a: 1 }, 'a.b.c')).toBeUndefined()
    expect(decodeJwt('not-a-jwt')).toEqual({})
  })
  it('flags platform admins from the roles claim and prefers the display name', () => {
    expect(identityFrom(user(['mason-admin'], { name: 'Root Admin', email: 'root@example.com' }), cfg)).toEqual({ subject: 'u1', name: 'Root Admin', email: 'root@example.com', admin: true })
    expect(identityFrom(user(['other'], { preferred_username: 'alice' }), cfg)).toMatchObject({ name: 'alice', admin: false })
    expect(identityFrom(user([]), cfg).name).toBe('u1')
  })
  it('builds initials', () => {
    expect(initialsOf('Alice Dev')).toBe('AD')
    expect(initialsOf('root')).toBe('R')
    expect(initialsOf('')).toBe('?')
  })
})
