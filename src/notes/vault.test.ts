import { describe, expect, it } from 'vitest'
import {
  backlinksOf, bodyToMarkdown, localGraph, buildGraph, buildTree, cleanFolder, folderList, htmlToMarkdown, isMarkdownBody, linkTargets, markdownToBody,
  nameProblem, parseLinks, rebase, renameLinksIn, resolveLink, uniqueName, type VaultNote,
} from './vault'
import { layoutGraph } from './graphLayout'
import { parseInline, parseMarkdown, toggleTask } from './markdown'
import { sanitizeNoteHtml } from './sanitize'

const note = (id: string, title: string, folder = '', links: string[] = []): VaultNote => ({ id, title, folder, links })

describe('link parsing', () => {
  it('reads plain links, aliases, headings, paths and embeds', () => {
    const l = parseLinks('See [[Alpha]], [[Beta|the second]], [[Gamma#Plan]] and ![[Projects/Delta.md]].')
    expect(l.map((x) => [x.target, x.heading, x.alias, x.embed])).toEqual([
      ['Alpha', null, null, false], ['Beta', null, 'the second', false], ['Gamma', 'Plan', null, false], ['Projects/Delta', null, null, true],
    ])
    expect(l[0].start).toBe(4)
  })
  it('leaves out links in code, links to the same note and broken brackets', () => {
    const md = 'a `[[NotThis]]` b\n```\n[[NorThis]]\n```\n[[#Heading]] [[ Yes ]] [[no\n]] [x]'
    expect(parseLinks(md).map((l) => l.target)).toEqual(['Yes'])
  })
  it('lists each target once, ignoring case', () => {
    expect(linkTargets('[[A]] [[a]] [[B|x]] [[A#h]]')).toEqual(['A', 'B'])
  })
  it('renames links, keeping alias, heading and embed, and not touching code', () => {
    const md = '[[Old]] [[old|alias]] ![[Old#H]] [[Work/Old]] [[Other]] `[[Old]]`'
    expect(renameLinksIn(md, { title: 'Old', folder: 'Work' }, { title: 'New', folder: 'Archive' }))
      .toBe('[[New]] [[New|alias]] ![[New#H]] [[Archive/New]] [[Other]] `[[Old]]`')
  })
})

describe('names and folders', () => {
  it('checks names', () => {
    expect(nameProblem('Plan')).toBeNull()
    expect(nameProblem('  ')).toMatch(/needed/)
    expect(nameProblem('a/b')).toMatch(/cannot hold/)
    expect(nameProblem('a[b]')).toMatch(/cannot hold/)
    expect(nameProblem('x'.repeat(121))).toMatch(/at most/)
  })
  it('cleans folder paths', () => {
    expect(cleanFolder(' Work / 2026/ ')).toBe('Work/2026')
    expect(cleanFolder('')).toBe('')
    expect(cleanFolder(null)).toBe('')
    expect(cleanFolder('a/../b')).toBeNull()
    expect(cleanFolder('a/b#c')).toBeNull()
  })
  it('moves paths and picks free names', () => {
    expect(rebase('a/b/c', 'a', 'x')).toBe('x/b/c')
    expect(rebase('a', 'a', 'x/y')).toBe('x/y')
    expect(uniqueName('Untitled', ['untitled', 'Untitled 1'])).toBe('Untitled 2')
    expect(uniqueName('Plan', [])).toBe('Plan')
  })
})

describe('the tree', () => {
  it('puts notes in their folders, makes parents, keeps empty folders and sorts', () => {
    const t = buildTree([note('1', 'b note'), note('2', 'A note'), note('3', 'Deep', 'Work/2026'), note('4', 'Odd', 'bad/../path')], ['Archive', 'Work'])
    expect(t.notes.map((n) => n.title)).toEqual(['A note', 'b note', 'Odd'])
    expect(t.folders.map((f) => f.name)).toEqual(['Archive', 'Work'])
    expect(t.folders[1].folders[0]).toMatchObject({ path: 'Work/2026', name: '2026' })
    expect(t.folders[1].folders[0].notes.map((n) => n.id)).toEqual(['3'])
    expect(folderList(t)).toEqual(['', 'Archive', 'Work', 'Work/2026'])
  })
  it('sorts numbers by value', () => {
    const t = buildTree([note('1', 'Day 10'), note('2', 'Day 9')])
    expect(t.notes.map((n) => n.title)).toEqual(['Day 9', 'Day 10'])
  })
})

describe('resolving and the graph', () => {
  const notes = [
    note('a', 'Home', '', ['Plan', 'Work/Plan', 'Missing', 'home']),
    note('b', 'Plan', 'Personal', ['Home']),
    note('c', 'Plan', 'Work', ['Home', 'Home']),
    note('d', 'Alone', 'Work'),
  ]
  it('resolves by name, path and folder', () => {
    expect(resolveLink('plan', notes, 'Work')?.id).toBe('c')
    expect(resolveLink('Plan', notes, '')?.id).toBe('b')
    expect(resolveLink('Work/Plan', notes)?.id).toBe('c')
    expect(resolveLink('Plan#x|y', notes, 'Work')?.id).toBe('c')
    expect(resolveLink('Missing', notes)).toBeNull()
  })
  it('makes one edge per linked pair, none to itself, and counts links', () => {
    const g = buildGraph(notes)
    expect(g.nodes).toHaveLength(4)
    const pairs = g.edges.map((e) => [e.source, e.target].sort().join('-')).sort()
    expect(pairs).toEqual(['a-b', 'a-c'])
    expect(g.nodes.find((n) => n.id === 'a')?.degree).toBe(2)
    expect(g.nodes.find((n) => n.id === 'd')?.degree).toBe(0)
  })
  it('keeps the notes within two links for "This note"', () => {
    const g = buildGraph([note('1', 'A', '', ['B']), note('2', 'B', '', ['C']), note('3', 'C', '', ['D']), note('4', 'D'), note('5', 'E')])
    expect(localGraph(g, '1').nodes.map((n) => n.id).sort()).toEqual(['1', '2', '3'])
    expect(localGraph(g, '1', 1).edges).toEqual([{ source: '1', target: '2' }])
    expect(localGraph(g, '5').nodes.map((n) => n.id)).toEqual(['5'])
    expect(localGraph(g, null).nodes).toEqual([])
  })
  it('finds backlinks', () => {
    expect(backlinksOf('a', notes).map((n) => n.id)).toEqual(['b', 'c'])
    expect(backlinksOf('c', notes).map((n) => n.id)).toEqual(['a'])
    expect(backlinksOf('d', notes)).toEqual([])
  })
  it('lays the graph out the same way every time, inside the box, linked notes nearer', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    const edges = [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }]
    const p1 = layoutGraph(ids, edges, { size: 400 })
    const p2 = layoutGraph(ids, edges, { size: 400 })
    expect([...p1.entries()]).toEqual([...p2.entries()])
    for (const p of p1.values()) expect(Math.abs(p.x) <= 200 && Math.abs(p.y) <= 200).toBe(true)
    const dist = (x: string, y: string) => Math.hypot(p1.get(x)!.x - p1.get(y)!.x, p1.get(x)!.y - p1.get(y)!.y)
    expect(dist('a', 'b')).toBeLessThan(dist('a', 'f'))
    expect(layoutGraph([], []).size).toBe(0)
    expect(layoutGraph(['x'], []).get('x')).toEqual({ x: 0, y: 0 })
  })
})

describe('the stored body', () => {
  it('keeps markdown exactly through the sanitiser', () => {
    const md = '# Title\n\n  - item & <b>not html</b> [[Link]]\n\t\tcode\n```\nx < y\n```\n\n'
    const body = sanitizeNoteHtml(markdownToBody(md))
    expect(isMarkdownBody(body)).toBe(true)
    expect(bodyToMarkdown(body)).toBe(md)
    expect(markdownToBody('  \n ')).toBe('')
    expect(bodyToMarkdown('')).toBe('')
  })
  it('reads the assistant\'s paragraphs as lines', () => {
    expect(bodyToMarkdown('<p>one</p><p>two<br>three</p>')).toBe('one\ntwo\nthree')
  })
  it('converts a rich-text body to markdown', () => {
    const html = '<h2>Plan</h2><p>Some <b>bold</b>, <i>it</i>, <s>old</s>, <code>x</code> and <a href="https://e.com">a link</a>.</p>'
      + '<ul data-type="checklist"><li data-checked="true">done</li><li data-checked="false">todo</li></ul>'
      + '<ol><li>one<ul><li>sub</li></ul></li><li>two</li></ol><blockquote><p>quoted</p></blockquote><pre>a\nb</pre>'
      + '<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><p><img data-att="att_x1"></p>'
    expect(isMarkdownBody(html)).toBe(false)
    expect(htmlToMarkdown(html)).toBe([
      '## Plan', 'Some **bold**, *it*, ~~old~~, `x` and [a link](https://e.com).', '- [x] done', '- [ ] todo',
      '1. one', '   - sub', '2. two', '> quoted', '```', 'a', 'b', '```', '| A | B |', '| --- | --- |', '| 1 | 2 |', '![image](att:att_x1)',
    ].join('\n'))
  })
})

describe('markdown reading', () => {
  it('reads inline pieces', () => {
    expect(parseInline('**b** *i* ~~s~~ ==m== `c` snake_case_name')).toEqual([
      { k: 'b', kids: [{ k: 'text', v: 'b' }] }, { k: 'text', v: ' ' }, { k: 'i', kids: [{ k: 'text', v: 'i' }] }, { k: 'text', v: ' ' },
      { k: 's', kids: [{ k: 'text', v: 's' }] }, { k: 'text', v: ' ' }, { k: 'mark', kids: [{ k: 'text', v: 'm' }] }, { k: 'text', v: ' ' },
      { k: 'code', v: 'c' }, { k: 'text', v: ' snake_case_name' },
    ])
    expect(parseInline('[[Plan#Next|soon]]')).toEqual([{ k: 'wiki', target: 'Plan', heading: 'Next', label: 'soon', embed: false }])
    expect(parseInline('[x](javascript:alert(1))')[0]).toEqual({ k: 'text', v: 'x' })
    expect(parseInline('go https://e.com/a.')[1]).toEqual({ k: 'link', href: 'https://e.com/a', kids: [{ k: 'text', v: 'https://e.com/a' }] })
    expect(parseInline('![pic](att:att_9)')).toEqual([{ k: 'img', att: 'att_9', alt: 'pic' }])
    expect(parseInline('![pic](https://e.com/x.png)')[0].k).toBe('text')
  })
  it('reads blocks, nested lists and tasks with their lines', () => {
    const md = '# T\npara one\nline two\n\n- [ ] task\n  - [x] sub\n- plain\n\n> q\n\n---\n| a | b |\n|---|---|\n| 1 | 2 |'
    const b = parseMarkdown(md)
    expect(b.map((x) => x.k)).toEqual(['h', 'p', 'list', 'quote', 'hr', 'table'])
    const list = b[2] as Extract<(typeof b)[number], { k: 'list' }>
    expect(list.items.map((i) => [i.line, i.task])).toEqual([[4, false], [6, null]])
    const sub = list.items[0].sub[0] as typeof list
    expect(sub.items[0]).toMatchObject({ line: 5, task: true })
    expect(toggleTask(md, 5).split('\n')[5]).toBe('  - [ ] sub')
    expect(toggleTask(md, 4).split('\n')[4]).toBe('- [x] task')
  })
})
