/** a link's preview made on the writer's computer (link-preview.ts): pages, pictures, videos, and the web access rules */
import { describe, expect, it } from 'vitest'
import { linkPreview, pageTags, videoOf } from './link-preview.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const publicDns = async () => ['93.184.216.34']
const answer = (body: string | Buffer, o: { status?: number; type?: string; location?: string } = {}) =>
  new Response(o.status && o.status >= 300 && o.status < 400 ? null : new Uint8Array(typeof body === 'string' ? Buffer.from(body) : body), { status: o.status ?? 200, headers: { 'content-type': o.type ?? 'text/html; charset=utf-8', ...(o.location ? { location: o.location } : {}) } })

describe('link previews', () => {
  it('reads the video of YouTube and Vimeo links, and nothing else', () => {
    for (const l of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10', 'https://youtu.be/dQw4w9WgXcQ', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ', 'https://youtube.com/live/dQw4w9WgXcQ']) {
      expect(videoOf(l), l).toEqual({ provider: 'youtube', id: 'dQw4w9WgXcQ' })
    }
    expect(videoOf('https://vimeo.com/76979871')).toEqual({ provider: 'vimeo', id: '76979871' })
    expect(videoOf('https://player.vimeo.com/video/76979871')).toEqual({ provider: 'vimeo', id: '76979871' })
    for (const l of ['http://youtu.be/dQw4w9WgXcQ', 'https://youtube.com/watch?v=short', 'https://notyoutube.com/watch?v=dQw4w9WgXcQ', 'https://vimeo.com/channels/staff', 'https://example.com/']) expect(videoOf(l), l).toBeNull()
  })

  it('takes the Open Graph tags of a page, else its title and description', () => {
    const t = pageTags(`<html><head><title>Plain &amp; simple</title><meta name="description" content="Words">
      <meta property="og:title" content="The &quot;real&quot; title"><meta content='Shop' property='og:site_name'><meta property="og:image" content="/pic.png"></head><body>x</body></html>`)
    expect(t).toEqual({ title: 'The "real" title', description: 'Words', site: 'Shop', image: '/pic.png' })
    expect(pageTags('<head><title>  Only   a title </title></head>')).toEqual({ title: 'Only a title', description: '', site: '', image: '' })
  })

  it('a page: its tags and its picture (fetched here, at a public address); a picture link; a video by its oEmbed answer', async () => {
    const asked: string[] = []
    const f = (async (u: string) => {
      asked.push(u)
      if (u === 'https://blog.example.com/post') return answer('<head><meta property="og:title" content="How we did GST"><meta property="og:description" content="A blog post"><meta property="og:image" content="https://cdn.example.com/a.png"></head>')
      if (u === 'https://cdn.example.com/a.png' || u === 'https://example.com/photo.png') return answer(PNG, { type: 'image/png' })
      if (u.startsWith('https://www.youtube.com/oembed')) return answer(JSON.stringify({ title: 'A video', author_name: 'A channel', thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' }), { type: 'application/json' })
      if (u.startsWith('https://i.ytimg.com/')) return answer(PNG, { type: 'image/jpeg' })
      return answer('', { status: 404 })
    }) as unknown as typeof fetch
    const deps = { fetchImpl: f, lookup: publicDns }
    const page = await linkPreview('https://blog.example.com/post', deps)
    expect(page).toMatchObject({ kind: 'page', title: 'How we did GST', description: 'A blog post', site: 'blog.example.com', video: null, image: { type: 'image/png' } })
    expect(Buffer.from(page.image!.data, 'base64').equals(PNG)).toBe(true)
    expect(await linkPreview('https://example.com/photo.png', deps)).toMatchObject({ kind: 'image', site: 'example.com', image: { type: 'image/png' } })
    expect(await linkPreview('https://youtu.be/dQw4w9WgXcQ', deps)).toMatchObject({ kind: 'video', title: 'A video', description: 'by A channel', site: 'YouTube', video: { provider: 'youtube', id: 'dQw4w9WgXcQ' }, image: { type: 'image/jpeg' } })
    expect(asked.some((u) => u.includes('youtu.be'))).toBe(false) // the video's own page is not read
  })

  it('only https and public addresses; a picture that is not one is left out; a file that is neither page nor picture is refused', async () => {
    let fetched = 0
    const f = (async (u: string) => {
      fetched++
      if (u.endsWith('/doc')) return answer('%PDF', { type: 'application/pdf' })
      if (u.endsWith('/in')) return answer('<head><meta property="og:image" content="https://10.0.0.5/x.png"><title>In</title></head>')
      return answer('', { status: 404 })
    }) as unknown as typeof fetch
    await expect(linkPreview('http://example.com/', { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/https/)
    await expect(linkPreview('https://router.local/', { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/public/)
    await expect(linkPreview('https://inside.example.com/', { fetchImpl: f, lookup: async () => ['192.168.1.4'] })).rejects.toThrow(/public/)
    expect(fetched).toBe(0)
    await expect(linkPreview('https://example.com/doc', { fetchImpl: f, lookup: publicDns })).rejects.toThrow(/not a page or a picture/)
    expect(await linkPreview('https://example.com/in', { fetchImpl: f, lookup: publicDns })).toMatchObject({ kind: 'page', title: 'In', image: null })
  })
})
