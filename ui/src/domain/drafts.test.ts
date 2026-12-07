import { describe, expect, it } from 'vitest'
import { compareVersions, countBySeverity, declaredVersion, withVersion } from './drafts'

describe('declaredVersion', () => {
  it('reads info.version from JSON and from YAML', () => {
    expect(declaredVersion('{"openapi":"3.1.0","info":{"title":"T","version":"1.2.3"}}')).toBe('1.2.3')
    expect(declaredVersion('openapi: 3.1.0\ninfo:\n  title: T\n  version: "1.2.3" # current\npaths: {}\n')).toBe('1.2.3')
    expect(declaredVersion('openapi: 3.1.0\ninfo:\n  title: T\npaths:\n  /a:\n    version: 9.9.9\n')).toBeUndefined()
    expect(declaredVersion('{"info":{"version":2}}')).toBeUndefined()
    expect(declaredVersion('')).toBeUndefined()
  })
})

describe('withVersion', () => {
  it('changes info.version of a JSON contract and leaves the rest alone', () => {
    const out = withVersion('{"info":{"title":"T","version":"1.0.0"},"paths":{}}', '2.0.0')!
    expect(JSON.parse(out)).toEqual({ info: { title: 'T', version: '2.0.0' }, paths: {} })
  })
  it('does not touch YAML or documents without info', () => {
    expect(withVersion('info:\n  version: 1.0.0\n', '2.0.0')).toBeUndefined()
    expect(withVersion('{"paths":{}}', '2.0.0')).toBeUndefined()
  })
})

describe('compareVersions', () => {
  it('orders by semver, with pre-releases below their release', () => {
    const sorted = ['1.10.0', '1.2.0', '2.0.0-rc.1', '2.0.0', '1.2.0-beta.2', '1.2.0-beta.10'].sort(compareVersions)
    expect(sorted).toEqual(['1.2.0-beta.2', '1.2.0-beta.10', '1.2.0', '1.10.0', '2.0.0-rc.1', '2.0.0'])
  })
})

it('counts changes by severity', () => {
  const c = (severity: 'breaking' | 'warning' | 'non_breaking') => ({ rule: 'r', severity, location: 'l', message: 'm' })
  expect(countBySeverity([c('breaking'), c('warning'), c('non_breaking'), c('non_breaking')])).toEqual({ breaking: 1, warning: 1, compatible: 2 })
})
