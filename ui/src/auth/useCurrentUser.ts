import { authEnabled, logout, useAuth } from './auth'

export interface CurrentUser {
  name: string
  /** Username-like handle shown under the name. */
  handle: string
  initials: string
  /** Backend identity (`sub`); undefined in the local mock. */
  subject?: string
  admin: boolean
  /** True when signed in through the IdP; false for the local mock identity. */
  signedIn: boolean
  signOut?: () => void
}

export const initialsOf = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'

const MOCK: CurrentUser = { name: 'Lena Fischer', handle: 'lena.fischer', initials: 'LF', admin: false, signedIn: false }

export function useCurrentUser(): CurrentUser {
  const identity = useAuth((s) => s.identity)
  if (!authEnabled() || !identity) return MOCK
  return {
    name: identity.name,
    handle: identity.email || identity.subject,
    initials: initialsOf(identity.name),
    subject: identity.subject,
    admin: identity.admin,
    signedIn: true,
    signOut: () => void logout(),
  }
}
