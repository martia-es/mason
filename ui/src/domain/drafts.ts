import type { ChangeSeverity, ContractChange } from './types'

/** `info.version` of a contract written as JSON or YAML, without parsing YAML. */
export function declaredVersion(text: string): string | undefined {
  try {
    const v = (JSON.parse(text) as { info?: { version?: unknown } })?.info?.version
    return typeof v === 'string' ? v : undefined
  } catch {
    const info = text.match(/^info:\s*\n((?:[ \t]+.*\n?|\n)*)/m)?.[1] ?? ''
    return info.match(/^[ \t]+version:\s*["']?([^"'\s#]+)/m)?.[1]
  }
}

/** The same contract with another `info.version`; only for JSON (YAML would lose its formatting). */
export function withVersion(text: string, version: string): string | undefined {
  try {
    const doc = JSON.parse(text) as { info?: Record<string, unknown> }
    if (!doc || typeof doc !== 'object' || !doc.info) return undefined
    doc.info.version = version
    return JSON.stringify(doc, null, 2)
  } catch {
    return undefined
  }
}

export const SEVERITY: Record<ChangeSeverity, { label: string; cls: string }> = {
  breaking: { label: 'Breaking', cls: 'c-rose' },
  warning: { label: 'Review', cls: 'c-sand' },
  non_breaking: { label: 'Compatible', cls: 'c-mint' },
}

export const countBySeverity = (changes: ContractChange[]) => ({
  breaking: changes.filter((c) => c.severity === 'breaking').length,
  warning: changes.filter((c) => c.severity === 'warning').length,
  compatible: changes.filter((c) => c.severity === 'non_breaking').length,
})

/** Semver order for version labels; pre-releases rank below their release. */
export function compareVersions(a: string, b: string): number {
  const parse = (s: string) => {
    const m = s.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/)
    return m ? { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] } : undefined
  }
  const x = parse(a), y = parse(b)
  if (!x || !y) return a.localeCompare(b)
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i]
  if (!x.pre && !y.pre) return 0
  if (!x.pre) return 1
  if (!y.pre) return -1
  return x.pre.localeCompare(y.pre, undefined, { numeric: true })
}
