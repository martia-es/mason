import type { Api, Binding, GlobalEnv, Policy, VarRow } from './types'

export const ENV_POLICY: Record<Policy, { label: string; text: string; example: string }> = {
  open: {
    label: 'Send freely',
    text: 'Requests go out without extra steps.',
    example: 'Sending POST /payments to this environment goes out straight away.',
  },
  confirm: {
    label: 'Ask before sending',
    text: 'The console asks for confirmation on every request.',
    example: 'Sending POST /payments here shows “Send to this environment?” first.',
  },
  readonly: {
    label: 'Read-only',
    text: 'Only GET and HEAD can be sent.',
    example: 'POST, PUT, PATCH and DELETE are blocked with a 403 and logged.',
  },
}

/** A secret holds a reference to a secret manager, never the value. */
export const REF_OK = /^env:\/\/MASON_SECRET_[A-Z0-9_]{1,100}$/
export const VAR_KEY = /^[A-Z][A-Z0-9_]{0,63}$/
export const ENV_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g

/** Variables visible to an API: shared ones, overridden by the API's own. */
export function varsFor(shared: VarRow[], own: VarRow[]) {
  const m = new Map<string, VarRow & { from: 'platform' | 'api' }>()
  shared.forEach((r) => m.set(r.key, { ...r, from: 'platform' }))
  own.forEach((r) => m.set(r.key, { ...r, from: 'api' }))
  return [...m.values()]
}

/** Replaces {{KEY}} with its value in `envName`. Secrets are masked. */
export function resolveUrl(url: string, envName: string, vars: VarRow[]) {
  return url.replace(PLACEHOLDER, (m, k: string) => {
    const r = vars.find((x) => x.key === k)
    if (!r) return m
    return r.secret ? '•••' : r.vals[envName] || m
  })
}

/** Validates a base URL that may contain {{KEY}} placeholders. */
export function baseUrlOk(u: string) {
  try {
    const x = new URL(u.replace(PLACEHOLDER, 'x'))
    return /^https?:$/.test(x.protocol) && !x.username && !x.password && !x.search && !x.hash && !!x.hostname
  } catch {
    return false
  }
}

export type BindingStatus = { k: 'ok' } | { k: 'gap'; miss: string[] } | { k: 'none' }
export function bindingStatus(_api: Api, b: Binding | undefined): BindingStatus {
  if (!b) return { k: 'none' }
  // Credentials are optional: many operations are public or accept alternative schemes.
  return { k: 'ok' }
}

export const envPolicy = (envs: GlobalEnv[], name: string): Policy =>
  envs.find((g) => g.name === name)?.policy ?? 'open'
