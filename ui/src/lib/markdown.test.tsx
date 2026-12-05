import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

const html = (text: string, inline = false) => render(<Markdown text={text} inline={inline} />).container.innerHTML

describe('Markdown', () => {
  it('renders blocks and inline formatting', () => {
    const out = html('# Title\n\nHello **world** and *you* with `code`.\n\n- a\n- b\n\n1. one\n2. two')
    expect(out).toContain('<h3>Title</h3>')
    expect(out).toContain('<strong>world</strong>')
    expect(out).toContain('<em>you</em>')
    expect(out).toContain('<code>code</code>')
    expect(out).toContain('<ul><li>a</li><li>b</li></ul>')
    expect(out).toContain('<ol><li>one</li><li>two</li></ol>')
  })
  it('keeps fenced code literal', () => {
    expect(html('```\n<b>x</b> *y*\n```')).toContain('&lt;b&gt;x&lt;/b&gt; *y*')
  })
  it('only turns http, https and mailto links into anchors', () => {
    const ok = html('[a](https://example.com/x) [m](mailto:a@b.co)')
    expect(ok).toContain('href="https://example.com/x"')
    expect(ok).toContain('rel="noopener noreferrer nofollow"')
    expect(ok).toContain('href="mailto:a@b.co"')
    for (const bad of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html;base64,AAAA)'])
      expect(html(bad)).not.toContain('<a')
  })
  it('never turns contract text into elements', () => {
    const out = html('<script>alert(1)</script> <img src=x onerror=alert(1)> **<b>**')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('<b>')
  })
  it('inline mode has no block wrappers; empty text renders nothing', () => {
    expect(html('Use **this**', true)).toBe('Use <strong>this</strong>')
    expect(html('  ')).toBe('')
  })
})
