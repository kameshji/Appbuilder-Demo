/**
 * Community (PA Studio): the preview of a link in a forum post, made on the WRITER's computer while they write. The
 * readers' computers fetch nothing from the link's site: the preview (title, description, site name and a picture,
 * made small by the portal and sent as one of the writer's pictures) travels with the post through the gateway, like
 * the post's own pictures. Only a video is played from its site, and only when the reader presses Play.
 *
 *  - a page: its Open Graph / Twitter card tags (og:title, og:description, og:site_name, og:image), else <title> and
 *    the description meta tag. Only the first PAGE_BYTES are read: the tags are in the head.
 *  - a picture (the address answers image/jpeg, png, webp or gif): the picture itself, kind "image".
 *  - a video on YouTube or Vimeo: its oEmbed answer (title, channel, thumbnail), kind "video". The gateway reads the
 *    video from the link again (forum.php fo_video_of); this one only shows it while writing.
 *
 * The rules of the assistant's web access hold (assistant/web.ts): https only, public addresses only (never this
 * computer, the home network or a metadata service), every redirect checked, a time limit, a size limit.
 */
import { decodeEntities, webAddress, webGetBytes, type WebDeps } from '../assistant/web.ts'

export const PAGE_BYTES = 512 * 1024
export const IMAGE_BYTES = 6 * 1024 * 1024
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

export type PreviewKind = 'page' | 'image' | 'video'
export interface Video { provider: 'youtube' | 'vimeo'; id: string }
export interface LinkPreview {
  url: string
  kind: PreviewKind
  title: string
  description: string
  site: string
  video: Video | null
  /** the picture as the site sent it (the portal makes it small before it is posted) */
  image: { type: string; data: string } | null
}

/** the video a link shows (the same rules as the gateway's fo_video_of) */
export function videoOf(link: string): Video | null {
  let u: URL
  try { u = new URL(link) } catch { return null }
  if (u.protocol !== 'https:') return null
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
  const path = u.pathname
  const yt = /^[A-Za-z0-9_-]{11}$/
  let m: RegExpExecArray | null
  if (host === 'youtu.be' && (m = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(path))) return { provider: 'youtube', id: m[1]! }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v')
    if (path === '/watch' && v && yt.test(v)) return { provider: 'youtube', id: v }
    if ((m = /^\/(shorts|embed|live|v)\/([A-Za-z0-9_-]{11})\/?$/.exec(path))) return { provider: 'youtube', id: m[2]! }
  }
  if (host === 'vimeo.com' && (m = /^\/(?:video\/)?([0-9]{1,12})\/?$/.exec(path))) return { provider: 'vimeo', id: m[1]! }
  if (host === 'player.vimeo.com' && (m = /^\/video\/([0-9]{1,12})\/?$/.exec(path))) return { provider: 'vimeo', id: m[1]! }
  return null
}

const clean = (s: string | undefined, max: number): string => decodeEntities((s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, max)

/** the preview tags of a page's head */
export function pageTags(html: string): { title: string; description: string; site: string; image: string } {
  const head = /<head[\s>][\s\S]*?<\/head>/i.exec(html)?.[0] ?? html.slice(0, PAGE_BYTES)
  const meta = new Map<string, string>()
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (n: string) => new RegExp(`\\b${n}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
    const key = attr('property') ?? attr('name')
    const content = attr('content')
    if (!key || !content) continue
    const k = (key[2] ?? key[3] ?? key[4] ?? '').toLowerCase()
    if (k && !meta.has(k)) meta.set(k, content[2] ?? content[3] ?? content[4] ?? '')
  }
  const pick = (...keys: string[]) => keys.map((k) => meta.get(k)).find((v) => v && v.trim()) ?? ''
  const title = clean(pick('og:title', 'twitter:title') || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1], 300)
  return {
    title,
    description: clean(pick('og:description', 'twitter:description', 'description'), 500),
    site: clean(pick('og:site_name', 'application-name'), 100),
    image: decodeEntities(pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src').trim()),
  }
}

/** a picture at a public https address, or null when there is none we take */
async function pictureAt(address: string, base: string, deps: WebDeps): Promise<LinkPreview['image']> {
  if (!address) return null
  let abs: string
  try { abs = new URL(address, base).href } catch { return null }
  const at = webAddress(abs)
  if ('problem' in at || at.url.protocol !== 'https:') return null
  try {
    const got = await webGetBytes(at.url, deps, IMAGE_TYPES.join(',') + ';q=0.9', IMAGE_BYTES, (type) => {
      if (!IMAGE_TYPES.includes(type.split(';')[0]!.trim())) throw new Error('not a picture')
    })
    if (got.cut || got.bytes.length < 32) return null
    return { type: got.type.split(';')[0]!.trim(), data: got.bytes.toString('base64') }
  } catch {
    return null
  }
}

const hostName = (u: URL): string => u.hostname.replace(/^www\./, '')

/** the preview of a link (throws a sentence for the writer when the address is not one we open) */
export async function linkPreview(link: unknown, deps: WebDeps = {}): Promise<LinkPreview> {
  if (typeof link !== 'string' || !/^https:\/\/\S+$/.test(link) || link.length > 300) throw new Error('A link starts with https:// and is at most 300 characters.')
  const at = webAddress(link)
  if ('problem' in at) throw new Error(at.problem)
  const url = at.url
  const video = videoOf(url.href)
  if (video) {
    const oembed = video.provider === 'youtube'
      ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${video.id}`)}`
      : `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${video.id}`)}`
    let info: { title?: string; author_name?: string; thumbnail_url?: string } = {}
    try {
      const got = await webGetBytes(new URL(oembed), deps, 'application/json', 64 * 1024)
      info = JSON.parse(got.bytes.toString('utf8')) as typeof info
    } catch {
      // a private or removed video: the link still plays (or says why) on its site
    }
    const thumb = info.thumbnail_url ?? (video.provider === 'youtube' ? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg` : '')
    return {
      url: url.href, kind: 'video', video,
      title: clean(info.title, 300), description: info.author_name ? clean(`by ${info.author_name}`, 500) : '',
      site: video.provider === 'youtube' ? 'YouTube' : 'Vimeo',
      image: await pictureAt(thumb, url.href, deps),
    }
  }
  let type = ''
  const got = await webGetBytes(url, deps, 'text/html,application/xhtml+xml;q=0.9,image/*;q=0.8', (t) => (IMAGE_TYPES.includes(t.split(';')[0]!.trim()) ? IMAGE_BYTES : PAGE_BYTES), (t) => {
    type = t.split(';')[0]!.trim()
    if (type && !/html|xml|text\//.test(type) && !IMAGE_TYPES.includes(type)) throw new Error(`This link is not a page or a picture we can show (${type}).`)
  })
  if (IMAGE_TYPES.includes(type)) {
    if (got.cut) throw new Error('This picture is larger than 6 MB. Link a smaller one, or add it as a picture.')
    return { url: got.url, kind: 'image', video: null, title: '', description: '', site: hostName(new URL(got.url)), image: { type, data: got.bytes.toString('base64') } }
  }
  const tags = pageTags(got.bytes.toString('utf8'))
  return {
    url: url.href, kind: 'page', video: null,
    title: tags.title, description: tags.description, site: tags.site || hostName(new URL(got.url)),
    image: await pictureAt(tags.image, got.url, deps),
  }
}
