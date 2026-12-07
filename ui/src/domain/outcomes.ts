import type { Api, Binding, Outcome } from './types'

export const OUT: Record<Outcome, [string, string]> = {
  ok: ['Succeeded', 'st-ok'],
  rejected: ['Refused', 'st-bad'],
  blocked: ['Blocked', 'st-bad'],
  rate_limited: ['Too many', 'st-bad'],
  upstream_error: ['Failed', 'st-bad'],
  disabled: ['Off', 'st-off'],
  unavailable: ['Unavailable', 'st-bad'],
  aborted: ['Closed by user', 'st-off'],
  started: ['No result', 'st-off'],
}

/** Mock only: lets a designer force each failure the real proxy can return. */
export const SCENARIOS: [string, string][] = [
  ['ok', 'Normal'],
  ['disabled', 'Console turned off (403)'],
  ['limiter', 'Limit check unavailable (503)'],
  ['blocked', 'Address not allowed (403)'],
  ['secret', 'Secret not set on the server (503)'],
  ['timeout', 'API does not answer (504)'],
  ['unreach', 'Cannot reach the API (502)'],
]

export interface ConsoleError {
  code: number
  tone: 'warn' | 'bad'
  title: string
  text: string
  link?: [string, string]
}

export function outcomeOf(scenario: string, left: number, a: Api, env: Binding): { out: Outcome; err: ConsoleError } | null {
  const envLink: [string, string] = ['Check the environment', `/apis/${a.slug}/environments?env=${env.name}`]
  if (scenario === 'disabled')
    return { out: 'disabled', err: { code: 403, tone: 'warn', title: 'The test console is off on this server.', text: 'It stays off until sign-in is in place, so nobody can send requests anonymously. An administrator can turn it on.' } }
  if (scenario === 'limiter')
    return { out: 'unavailable', err: { code: 503, tone: 'bad', title: 'Mason couldn’t check the rate limit, so it didn’t send.', text: 'When the limit can’t be verified the safe choice is to stop. Try again shortly.' } }
  if (left <= 0)
    return { out: 'rate_limited', err: { code: 429, tone: 'warn', title: 'You’ve reached the limit. Try again in 42 s.', text: 'The limit protects the APIs behind the console. It resets on its own.' } }
  const miss = a.auth.filter((s) => !env.creds[s])
  if (miss.length)
    return { out: 'rejected', err: { code: 409, tone: 'warn', title: `No credential for ${miss.join(', ')} in ${env.name}.`, text: 'This operation needs it and the environment has no secret reference for it yet.', link: ['Add the credential', `/apis/${a.slug}/environments?env=${env.name}`] } }
  if (scenario === 'secret')
    return { out: 'rejected', err: { code: 503, tone: 'bad', title: `The secret for ${a.auth[0]} isn’t set on the server.`, text: 'The reference is valid but its value is missing. The platform team needs to set it. Nothing was sent.' } }
  if (scenario === 'blocked')
    return { out: 'blocked', err: { code: 403, tone: 'bad', title: 'Mason isn’t allowed to call that address.', text: 'The environment points to a private or restricted network that this server hasn’t approved. Ask an administrator, or check the base URL.', link: envLink } }
  if (scenario === 'timeout')
    return { out: 'upstream_error', err: { code: 504, tone: 'bad', title: 'No response after 10 s.', text: 'The environment may be slow or down. Your request may or may not have reached it.' } }
  if (scenario === 'unreach')
    return { out: 'upstream_error', err: { code: 502, tone: 'bad', title: 'Couldn’t reach the API.', text: 'The connection failed. Check the environment’s base URL and that the service is running.', link: envLink } }
  return null
}

/** Turns an error from the service's proxy into what the console shows. */
export function consoleErrorOf(status: number, detail: string, a: Api, envName: string): ConsoleError {
  const envLink: [string, string] = ['Check the environment', `/apis/${a.slug}/environments?env=${envName}`]
  const warn = (text: string, link?: [string, string]): ConsoleError => ({ code: status, tone: 'warn', title: detail, text, link })
  const bad = (text: string, link?: [string, string]): ConsoleError => ({ code: status, tone: 'bad', title: detail, text, link })
  if (status === 403 && /read-only/i.test(detail)) return warn('An administrator sets this rule on the Environments page.', ['See environment rules', `/environments?env=${envName}`])
  if (status === 403 && /disabled/i.test(detail)) return warn('It stays off until sign-in is in place, so nobody can send requests anonymously.')
  if (status === 403) return bad('The address isn’t allowed, or you don’t have access to this API.', envLink)
  if (status === 409) return warn('Fix the environment or its variables, then try again.', envLink)
  if (status === 429) return warn('The limit protects the APIs behind the console. It resets on its own.')
  if (status === 502 || status === 504) return bad('The environment may be slow or down. Check its base URL.', envLink)
  if (status === 503) return bad('Mason couldn’t finish its checks or read a secret, so it sent nothing.')
  if (status === 0) return bad('Check that the catalog service is running.')
  return warn('The request doesn’t match the contract or the environment.', envLink)
}

export const STATUS_TEXT: Record<number, string> = { 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No content', 301: 'Moved', 302: 'Found', 304: 'Not modified', 400: 'Bad request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not found', 409: 'Conflict', 422: 'Unprocessable', 429: 'Too many requests', 500: 'Server error', 502: 'Bad gateway', 503: 'Unavailable', 504: 'Timeout' }
