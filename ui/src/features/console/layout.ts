/** Tab layout for the Endpoints workspace: one or two panes (split view), each with its own tabs. */
export interface Pane { tabs: string[]; active: string }
export interface Layout { panes: Pane[]; focus: number }
export type DropTo = { pane: number } | { split: 'left' | 'right' }

export const emptyLayout = (): Layout => ({ panes: [{ tabs: [], active: '' }], focus: 0 })

const where = (l: Layout, key: string) => l.panes.findIndex((p) => p.tabs.includes(key))

/** Opens a tab in the focused pane, or just focuses it if it is already open somewhere. */
export function openTab(l: Layout, key: string): Layout {
  const at = where(l, key)
  if (at >= 0) return { focus: at, panes: l.panes.map((p, i) => (i === at ? { ...p, active: key } : p)) }
  return { focus: l.focus, panes: l.panes.map((p, i) => (i === l.focus ? { tabs: [...p.tabs, key], active: key } : p)) }
}

export function closeTab(l: Layout, key: string): Layout {
  const at = where(l, key)
  if (at < 0) return l
  const panes = l.panes.map((p, i) => {
    if (i !== at) return p
    const idx = p.tabs.indexOf(key)
    const tabs = p.tabs.filter((t) => t !== key)
    return { tabs, active: p.active === key ? (tabs[idx] ?? tabs[idx - 1] ?? '') : p.active }
  })
  return tidy(panes, at)
}

/** Moves (or opens) a tab into another pane, or into a new pane on the left/right edge. */
export function moveTab(l: Layout, key: string, to: DropTo): Layout {
  const from = l.panes.map((p) => ({ ...p, tabs: p.tabs.filter((t) => t !== key) }))
    .map((p) => (p.tabs.includes(p.active) ? p : { ...p, active: p.tabs[0] ?? '' }))
  let panes: Pane[]
  if ('pane' in to) {
    panes = from.map((p, i) => (i === to.pane ? { tabs: [...p.tabs, key], active: key } : p))
  } else if (from.length >= 2) {
    const i = to.split === 'left' ? 0 : from.length - 1
    panes = from.map((p, j) => (j === i ? { tabs: [...p.tabs, key], active: key } : p))
  } else {
    const np: Pane = { tabs: [key], active: key }
    panes = to.split === 'left' ? [np, ...from] : [...from, np]
  }
  return tidy(panes, panes.findIndex((p) => p.tabs.includes(key)))
}

/** Drops empty panes (keeping at least one) and keeps `focus` valid. */
function tidy(panes: Pane[], focus: number): Layout {
  const target = panes[focus]
  const kept = panes.filter((p) => p.tabs.length) as Pane[]
  if (!kept.length) return emptyLayout()
  const f = target ? kept.indexOf(target) : -1
  return { panes: kept, focus: f >= 0 ? f : Math.min(focus, kept.length - 1) }
}
