export class ApiError extends Error {
  status: number
  detail?: unknown
  constructor(message: string, status: number, detail?: unknown) {
    super(message)
    this.status = status
    this.detail = detail
  }
}

/** Turns FastAPI's `detail` (string, validation list, or {errors: [...]}) into one readable sentence. */
export function describeDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail))
    return detail.map((d) => (d && typeof d === 'object' && 'msg' in d ? `${(d as { loc?: unknown[] }).loc?.slice(1).join('.') ?? ''} ${(d as { msg: string }).msg}`.trim() : String(d))).join('; ')
  if (detail && typeof detail === 'object' && 'errors' in detail) {
    const errors = (detail as { errors: unknown[] }).errors
    return errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ')
  }
  return 'The server rejected the request.'
}

export type Fetcher = typeof fetch

/**
 * Sent on every request. With sign-in on, the browser's session cookie authenticates, and the service only
 * accepts a write that also carries this header (a cross-site form or link can't add it).
 */
const CSRF = { 'X-Mason-CSRF': '1' }

/**
 * Small JSON client for services/catalog. `base` is where the API lives (the dev server proxies `/api`); it must
 * be the same site as the app, since the session is an HttpOnly cookie. No token ever passes through here.
 */
export function createClient(
  base = '/api',
  fetcher: Fetcher = (...a) => fetch(...a),
  /** Called on a 401 (the session ended): typically sends the browser to sign in again. */
  onUnauthorized?: () => void,
) {
  const failure = (res: Response, json: unknown) => {
    const detail = json && typeof json === 'object' && 'detail' in json ? (json as { detail: unknown }).detail : json
    const fallback = res.status === 403 ? 'You don’t have permission to do this.' : res.statusText
    return new ApiError(describeDetail(detail ?? fallback), res.status, detail)
  }

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', ...CSRF }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let res: Response
    try {
      res = await fetcher(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
    } catch {
      throw new ApiError('Can’t reach the catalog service. Is it running?', 0)
    }
    if (res.status === 204) return undefined as T
    const text = await res.text()
    const json = text ? safeJson(text) : undefined
    if (res.status === 401) onUnauthorized?.()
    if (!res.ok) throw failure(res, json)
    return json as T
  }
  const safeJson = (s: string) => { try { return JSON.parse(s) } catch { return undefined } }

  /** POST that answers with a text/event-stream (Mason's `/try/stream`): calls `on` per event. */
  async function stream(path: string, body: unknown, on: (event: string, data: Record<string, unknown>) => void, signal?: AbortSignal): Promise<void> {
    const headers: Record<string, string> = { Accept: 'text/event-stream', 'Content-Type': 'application/json', ...CSRF }
    let res: Response
    try {
      res = await fetcher(base + path, { method: 'POST', headers, body: JSON.stringify(body), signal })
    } catch (e) {
      if (signal?.aborted) return
      throw new ApiError('Can’t reach the catalog service. Is it running?', 0)
    }
    if (res.status === 401) onUnauthorized?.()
    if (!res.ok) throw failure(res, safeJson(await res.text()))
    const reader = res.body?.getReader()
    if (!reader) return
    const decoder = new TextDecoder()
    let buf = ''
    const frame = (raw: string) => {
      let event = 'message', data = ''
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data += line.slice(5).trim()
      }
      const parsed = data ? safeJson(data) : undefined
      if (parsed && typeof parsed === 'object') on(event, parsed as Record<string, unknown>)
    }
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) { frame(buf.slice(0, i)); buf = buf.slice(i + 2) }
      }
    } catch (e) {
      if (!signal?.aborted) throw e
    }
  }

  return {
    stream,
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
    patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
    del: <T = void>(path: string) => request<T>('DELETE', path),
  }
}
export type Client = ReturnType<typeof createClient>
