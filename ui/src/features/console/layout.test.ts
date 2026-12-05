import { describe, expect, it } from 'vitest'
import { closeTab, emptyLayout, moveTab, openTab } from './layout'

describe('tab layout', () => {
  const two = () => moveTab(openTab(openTab(emptyLayout(), 'a'), 'b'), 'b', { split: 'right' })

  it('opens tabs in the focused pane and re-focuses existing ones', () => {
    const l = openTab(openTab(openTab(emptyLayout(), 'a'), 'b'), 'a')
    expect(l.panes[0]).toEqual({ tabs: ['a', 'b'], active: 'a' })
  })
  it('splits to the right', () => {
    const l = two()
    expect(l.panes.map((p) => p.tabs)).toEqual([['a'], ['b']])
    expect(l.focus).toBe(1)
  })
  it('splits to the left', () => {
    const l = moveTab(openTab(openTab(emptyLayout(), 'a'), 'b'), 'b', { split: 'left' })
    expect(l.panes.map((p) => p.tabs)).toEqual([['b'], ['a']])
  })
  it('does not leave an empty pane when the only tab is dragged out', () => {
    const l = moveTab(openTab(emptyLayout(), 'a'), 'a', { split: 'right' })
    expect(l.panes).toHaveLength(1)
  })
  it('moves a tab between panes and removes the emptied one', () => {
    const l = moveTab(two(), 'b', { pane: 0 })
    expect(l.panes).toHaveLength(1)
    expect(l.panes[0].tabs).toEqual(['a', 'b'])
  })
  it('opens a tab dragged from the tree straight into a split', () => {
    const l = moveTab(openTab(emptyLayout(), 'a'), 'c', { split: 'right' })
    expect(l.panes.map((p) => p.tabs)).toEqual([['a'], ['c']])
  })
  it('closing the last tab of a pane collapses the split; neighbour becomes active', () => {
    expect(closeTab(two(), 'b').panes).toHaveLength(1)
    const l = closeTab(openTab(openTab(emptyLayout(), 'a'), 'b'), 'b')
    expect(l.panes[0]).toEqual({ tabs: ['a'], active: 'a' })
    expect(closeTab(l, 'a').panes[0].tabs).toEqual([])
  })
})
