import { create } from 'zustand'

/**
 * Sign-in is a Backend for Frontend (RFC 10017): services/catalog talks to the identity provider and keeps
 * the tokens; this app only ever has an HttpOnly session cookie it cannot read. So there is no token here.
 */

export interface Identity {
  subject: string
  name: string
  email: string
  /** Decided by the service from the identity provider's roles, never by the browser. */
  admin: boolean
}

interface AuthState {
  identity?: Identity
}
export const useAuth = create<AuthState>(() => ({}))

type Env = Record<string, string | undefined>

let enabled = false
/** `VITE_AUTH=oidc` turns sign-in on; anything else keeps the local, sign-in-free mode. */
export const authEnabled = () => enabled

const apiBase = (env: Env = import.meta.env) => env.VITE_API_URL ?? '/api'
const here = (loc: Location) => loc.pathname + loc.search + loc.hash

/** The service starts Authorization Code + PKCE with the identity provider and brings the browser back. */
export const loginUrl = (returnTo: string, base = apiBase()) => `${base}/auth/login?return_to=${encodeURIComponent(returnTo)}`

export function login(returnTo = here(window.location), loc: Pick<Location, 'assign'> = window.location) {
  loc.assign(loginUrl(returnTo))
}

/** Every request from this app carries it: a forged cross-site form can't, so it can't ride the cookie. */
export const CSRF_HEADER = { 'X-Mason-CSRF': '1' }

/** Ends Mason's session, then the identity provider's own one when it has a logout page. */
export async function logout(fetcher: typeof fetch = (...a) => fetch(...a), loc: Pick<Location, 'assign' | 'origin'> = window.location) {
  let next: string | null | undefined
  try {
    const res = await fetcher(`${apiBase()}/auth/logout`, { method: 'POST', headers: { ...CSRF_HEADER, Accept: 'application/json' } })
    next = res.ok ? ((await res.json()) as { logout_url?: string | null }).logout_url : undefined
  } catch { /* the cookie may already be gone: still leave */ }
  useAuth.setState({ identity: undefined })
  loc.assign(next || loc.origin + '/')
}

interface MeDto { subject: string; email?: string; name?: string; is_admin?: boolean }

export function identityFrom(me: MeDto): Identity {
  return { subject: me.subject, name: me.name || me.email || me.subject, email: me.email || '', admin: me.is_admin === true }
}

const SIGN_IN_ERRORS: Record<string, string> = {
  sign_in_failed: 'The identity provider did not complete the sign-in, or its answer could not be verified.',
}

/**
 * Runs before the first render: asks the service who we are. `redirecting` means the browser is on its way to
 * sign in, so the app should not render yet.
 */
export async function initAuth(
  env: Env = import.meta.env,
  fetcher: typeof fetch = (...a) => fetch(...a),
  loc: Location = window.location,
): Promise<'ready' | 'redirecting'> {
  enabled = env.VITE_AUTH === 'oidc'
  if (!enabled) return 'ready'
  const error = new URLSearchParams(loc.search).get('auth_error')
  if (error) {
    window.history.replaceState(null, '', loc.pathname)
    throw new Error(SIGN_IN_ERRORS[error] ?? 'Sign-in failed.')
  }
  let res: Response
  try {
    res = await fetcher(`${apiBase(env)}/me`, { headers: { Accept: 'application/json' } })
  } catch {
    throw new Error('Can’t reach the catalog service. Is it running?')
  }
  if (res.status === 401) {
    login(here(loc), loc)
    return 'redirecting'
  }
  if (!res.ok) throw new Error(`The catalog service answered ${res.status}.`)
  useAuth.setState({ identity: identityFrom((await res.json()) as MeDto) })
  return 'ready'
}
