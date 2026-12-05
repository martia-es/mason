import { InMemoryWebStorage, UserManager, WebStorageStateStore, type User } from 'oidc-client-ts'
import { create } from 'zustand'

export type Provider = 'keycloak' | 'entra' | 'okta' | 'google'
const PROVIDERS: Provider[] = ['keycloak', 'entra', 'okta', 'google']

export interface AuthConfig {
  provider: Provider
  authority: string
  clientId: string
  scope: string
  /** Which token authenticates against the service: Google has no JWT access token, so it uses the ID token. */
  token: 'access' | 'id'
  /** Google insists on one even with PKCE. It is not confidential in a browser: the service restricts by domain. */
  clientSecret?: string
  /** Extra authorize-request params (offline access for refresh tokens). */
  extraQuery?: Record<string, string>
}

export interface Identity {
  subject: string
  name: string
  email: string
  /** Comes from the service (`/me`): the token's claims are never trusted for permissions. */
  admin: boolean
}

type Env = Record<string, string | undefined>

/**
 * `VITE_AUTH=oidc` turns sign-in on; anything else keeps the local, sign-in-free mode.
 * `VITE_OIDC_PROVIDER` (keycloak | entra | okta | google) fills in the defaults of each identity provider.
 */
export function readConfig(env: Env = import.meta.env): AuthConfig | undefined {
  if (env.VITE_AUTH !== 'oidc') return undefined
  const provider = (env.VITE_OIDC_PROVIDER || 'keycloak') as Provider
  if (!PROVIDERS.includes(provider)) throw new Error(`VITE_OIDC_PROVIDER must be one of ${PROVIDERS.join(', ')}.`)
  const need = (v: string | undefined, name: string) => {
    if (!v) throw new Error(`VITE_AUTH=oidc with ${provider} needs ${name}.`)
    return v
  }
  const clientId = need(env.VITE_OIDC_CLIENT_ID || (provider === 'keycloak' ? 'mason-portal' : ''), 'VITE_OIDC_CLIENT_ID')
  const base = { provider, clientId, token: 'access' as const }
  let cfg: AuthConfig
  switch (provider) {
    case 'entra': {
      const authority = env.VITE_OIDC_AUTHORITY || `https://login.microsoftonline.com/${need(env.VITE_OIDC_TENANT, 'VITE_OIDC_TENANT')}/v2.0`
      // The API scope (api://<client-id>/<scope>) is what makes Entra issue an access token for Mason's service.
      const api = need(env.VITE_OIDC_API_SCOPE, 'VITE_OIDC_API_SCOPE (e.g. api://<client-id>/access_as_user)')
      cfg = { ...base, authority, scope: `openid profile email offline_access ${api}` }
      break
    }
    case 'okta':
      cfg = { ...base, authority: need(env.VITE_OIDC_AUTHORITY, 'VITE_OIDC_AUTHORITY'), scope: 'openid profile email' }
      break
    case 'google':
      cfg = {
        ...base, authority: 'https://accounts.google.com', scope: 'openid profile email', token: 'id',
        clientSecret: env.VITE_OIDC_CLIENT_SECRET || undefined,
        extraQuery: { access_type: 'offline' },
      }
      break
    default:
      cfg = { ...base, authority: need(env.VITE_OIDC_AUTHORITY, 'VITE_OIDC_AUTHORITY'), scope: 'openid profile email' }
  }
  return { ...cfg, scope: env.VITE_OIDC_SCOPE || cfg.scope }
}

export function identityFrom(user: Pick<User, 'profile'>): Identity {
  const p = user.profile as Record<string, unknown>
  const str = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '')
  const mail = str('email') || (str('preferred_username').includes('@') ? str('preferred_username') : '')
  return {
    subject: user.profile.sub,
    name: str('name') || str('preferred_username') || mail || user.profile.sub,
    email: mail,
    admin: false,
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
  session.token = (config?.token === 'id' ? u?.id_token : u?.access_token) || undefined
  // A refreshed token keeps the admin flag the service already told us about.
  useAuth.setState((s) => ({ identity: u && config ? { ...identityFrom(u), admin: s.identity?.subject === u.profile.sub && s.identity.admin } : undefined }))
}

/** Asks the service who we are: it alone decides who is a platform admin. Failure just leaves admin off. */
export async function syncAdmin(base = import.meta.env.VITE_API_URL ?? '/api', fetcher: typeof fetch = (...a) => fetch(...a), t = getToken()) {
  if (!t) return
  try {
    const res = await fetcher(`${base}/me`, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' } })
    const me = res.ok ? ((await res.json()) as { is_admin?: unknown }) : undefined
    if (typeof me?.is_admin === 'boolean') useAuth.setState((s) => (s.identity ? { identity: { ...s.identity, admin: me.is_admin as boolean } } : s))
  } catch { /* shown as a regular user */ }
}

const here = (loc: Location) => loc.pathname + loc.search + loc.hash

export function login(returnTo = here(window.location)) {
  return manager?.signinRedirect({ state: { returnTo } })
}

/** Drops the token held in memory and asks the IdP for a new one (silent if its own session is still alive). */
export async function renewSession() {
  if (!manager) return
  await manager.removeUser()
  setUser(null)
  await login()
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
    response_type: 'code', // Authorization Code + PKCE (S256)
    scope: cfg.scope,
    client_secret: cfg.clientSecret,
    extraQueryParams: cfg.extraQuery,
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
