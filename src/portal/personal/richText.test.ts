import { describe, expect, it } from 'vitest'
import { linkParts, safeHref, sanitizeHtml } from './richText'

describe('copied HTML is shown only through the allow-list (sanitizeHtml)', () => {
  it('keeps formatting, lists, tables and safe links', () => {
    expect(sanitizeHtml('<p><b>Quote</b> for <i>Nair</i></p><ul><li>one</li></ul>')).toBe('<p><b>Quote</b> for <i>Nair</i></p><ul><li>one</li></ul>')
    expect(sanitizeHtml('<a href="https://example.invalid/q" class="x" onclick="steal()">open</a>'))
      .toBe('<a href="https://example.invalid/q" target="_blank" rel="noopener noreferrer nofollow">open</a>')
    expect(sanitizeHtml('<table><tr><td colspan="2" width="9">a</td></tr></table>')).toBe('<table><tr><td colspan="2">a</td></tr></table>')
    expect(sanitizeHtml('<span style="color: #c00; font-weight: bold; position: fixed">red</span>')).toBe('<span style="color: #c00; font-weight: bold">red</span>')
  })

  it('takes only the copied part of what Windows puts on the clipboard', () => {
    const cf = "<html><head><style>p{}</style></head><body><!--StartFragment--><b>only this</b><!--EndFragment--></body></html>"
    expect(sanitizeHtml(cf)).toBe('<b>only this</b>')
  })

  it('never keeps scripts, events, frames, forms, styles sheets or pictures from elsewhere', () => {
    const bad = [
      '<script>alert(1)</script>ok', '<img src=x onerror=alert(1)>ok', '<iframe src="https://evil.invalid"></iframe>ok',
      '<a href="javascript:alert(1)">ok</a>', '<a href="java&#x09;script:alert(1)">ok</a>', '<a href=" &#106;avascript:alert(1)">ok</a>',
      '<svg onload=alert(1)><circle/></svg>ok', '<style>body{background:url(https://evil.invalid)}</style>ok', '<form action="x"><input value="y">ok</form>',
      '<span style="background: url(https://evil.invalid/t.png)">ok</span>', '<img src="https://evil.invalid/pixel.gif">ok', '<scr<script>ipt>alert(1)</script>ok',
      '<div onmouseover="x()">ok</div>', '<!-- <script>alert(1)</script> -->ok', '<object data="x"></object>ok',
    ]
    for (const b of bad) {
      const out = sanitizeHtml(b)
      expect(out, b).toContain('ok')
      expect(out, b).not.toMatch(/<script|onerror|onload|onclick|onmouseover|javascript:|<iframe|<svg|<style|<form|<input|url\(|evil\.invalid|<object/i)
    }
  })

  it('keeps a picture carried inside the copy', () => {
    expect(sanitizeHtml('<img src="data:image/png;base64,iVBORw0KGgo=" alt="logo">')).toBe('<img src="data:image/png;base64,iVBORw0KGgo=" alt="logo">')
    expect(sanitizeHtml('<img src="data:text/html;base64,PHNjcmlwdD4=">')).toBe('')
  })

  it('text stays text', () => {
    expect(sanitizeHtml('a < b & c > d')).toBe('a &lt; b & c &gt; d')
    expect(sanitizeHtml('<p>5 &lt; 6</p>')).toBe('<p>5 &lt; 6</p>')
  })
})

describe('web addresses in plain text are links (linkParts)', () => {
  it('cuts the text around the addresses, leaving out a full stop at the end', () => {
    expect(linkParts('See https://example.invalid/a?b=1. Or www.example.invalid, then call.')).toEqual([
      { text: 'See ' }, { text: 'https://example.invalid/a?b=1', href: 'https://example.invalid/a?b=1' }, { text: '. Or ' },
      { text: 'www.example.invalid', href: 'https://www.example.invalid' }, { text: ', then call.' },
    ])
    expect(linkParts('no address here')).toEqual([{ text: 'no address here' }])
    expect(linkParts('(https://example.invalid/x)')).toEqual([{ text: '(' }, { text: 'https://example.invalid/x', href: 'https://example.invalid/x' }, { text: ')' }])
  })
  it('only http, https and mailto', () => {
    expect(safeHref('mailto:a@example.invalid')).toBe('mailto:a@example.invalid')
    expect(safeHref('data:text/html,x')).toBeNull()
    expect(safeHref('file:///c:/x')).toBeNull()
  })
})
