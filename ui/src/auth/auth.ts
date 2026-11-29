import { InMemoryWebStorage, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts'
import { create } from 'zustand'

export interface AuthConfig {
  authority: string
  clientId: string
  adminRole: string
  rolesClaim: string
}

export interface Identity {
  subject: string
  name: string
  email: string
  admin: boolean
}

type Env = Record<string, string | undefined>

/** `VITE_AUTH=oidc` turns sign-in on; anything else keeps the local, sign-in-free mode. */
export function readConfig(env: Env = import.meta.env): AuthConfig | undefined {
  if (env.VITE_AUTH !== 'oidc') return undefined
  const authority = env.VITE_OIDC_AUTHORITY
  if (!authority) throw new Error('VITE_AUTH=oidc needs VITE_OIDC_AUTHORITY (the IdP issuer URL).')
  return {
    authority,
    clientId: env.VITE_OIDC_CLIENT_ID || 'mason-portal',
    adminRole: env.VITE_OIDC_ADMIN_ROLE || 'mason-admin',
    rolesClaim: env.VITE_OIDC_ROLES_CLAIM || 'realm_access.roles',
  }
}

/** Reads the payload of a JWT. Display only: the service is the one that validates the token. */
export function decodeJwt(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1]
    if (!part) return {}
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/')
    const json = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
    const v = JSON.parse(json)
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** Follows a dotted path (`realm_access.roles`) into a claims object. */
export function claimAt(claims: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), claims)
}

export function identityFrom(user: Pick<User, 'access_token' | 'profile'>, cfg: Pick<AuthConfig, 'adminRole' | 'rolesClaim'>): Identity {
  const p = user.profile as Record<string, unknown>
  const roles = claimAt({ ...decodeJwt(user.access_token), ...p }, cfg.rolesClaim)
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '')
  return {
    subject: user.profile.sub,
    name: str('name') || str('preferred_username') || str('email') || user.profile.sub,
    email: str('email'),
    admin: Array.isArray(roles) && roles.includes(cfg.adminRole),
  }
}

interface AuthState {
  identity?: Identity
}
/** The identity (never the token) is reactive; the token itself lives in `session` below. */
export const useAuth = create<AuthState>(() => ({}))

// In memory only: a reload drops it and the IdP's own session signs the user back in without a prompt.
const session: { token?: string } = {}
export const getToken = () => session.token

let config: AuthConfig | undefined
let manager: UserManager | undefined

export const authEnabled = () => config !== undefined

function setUser(u: User | null) {
  session.token = u?.access_token
  useAuth.setState({ identity: u && config ? identityFrom(u, config) : undefined })
}

const here = (loc: Location) => loc.pathname + loc.search + loc.hash

export function login(returnTo = here(window.location)) {
  return manager?.signinRedirect({ state: { returnTo } })
}

export async function logout() {
  if (!manager) return
  await manager.signoutRedirect({ post_logout_redirect_uri: window.location.origin })
}

/**
 * Called when the service answers 401: try a silent refresh once, otherwise send the user to sign in.
 * Resolves true when a fresh token is available and the request can be retried.
 */
export async function refreshSession(): Promise<boolean> {
  if (!manager) return false
  try {
    const u = await manager.signinSilent()
    if (u) { setUser(u); return true }
  } catch { /* fall through to a full sign-in */ }
  setUser(null)
  void login()
  return false
}

/**
 * Runs before the first render. Returns `ready` when there is a session (or sign-in is off) and
 * `redirecting` when the browser is on its way to the IdP, so the app should not render yet.
 */
export async function initAuth(cfg: AuthConfig | undefined = readConfig(), loc: Location = window.location): Promise<'ready' | 'redirecting'> {
  config = cfg
  if (!cfg) return 'ready'
  manager = new UserManager({
    authority: cfg.authority,
    client_id: cfg.clientId,
    redirect_uri: loc.origin + '/',
    post_logout_redirect_uri: loc.origin + '/',
    response_type: 'code', // Authorization Code + PKCE (S256), no client secret in the browser
    scope: 'openid profile email',
    userStore: new WebStorageStateStore({ store: new InMemoryWebStorage() }),
    // Only the short-lived state and code verifier of an in-flight sign-in survive the redirect.
    stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
    automaticSilentRenew: true, // refresh-token grant; no iframe
  })
  manager.events.addUserLoaded((u) => setUser(u))
  manager.events.addUserUnloaded(() => setUser(null))
  manager.events.addSilentRenewError(() => { setUser(null); void login() })

  const q = new URLSearchParams(loc.search)
  if (q.has('error')) throw new Error(q.get('error_description') || q.get('error') || 'Sign-in failed.')
  if (q.has('code') && q.has('state')) {
    const u = await manager.signinCallback()
    if (u) {
      setUser(u)
      const back = (u.state as { returnTo?: string } | undefined)?.returnTo
      window.history.replaceState(null, '', back && back.startsWith('/') ? back : '/')
      return 'ready'
    }
  }
  const existing = await manager.getUser()
  if (existing && !existing.expired) { setUser(existing); return 'ready' }
  await login()
  return 'redirecting'
}
