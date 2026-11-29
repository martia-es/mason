export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Highlights JSON. Everything is escaped first, so the result is safe to inject. */
export function highlightJson(json: unknown) {
  return esc(JSON.stringify(json, null, 2))
    .replace(/&quot;([^&]+?)&quot;:/g, '<span class="k">"$1"</span>:')
    .replace(/: (&quot;.*?&quot;)/g, ': <span class="s">$1</span>')
}

export function urlOk(u: string) {
  try {
    const x = new URL(u)
    return /^https?:$/.test(x.protocol) && !x.username && !x.password && !x.search && !x.hash && !!x.hostname
  } catch {
    return false
  }
}
