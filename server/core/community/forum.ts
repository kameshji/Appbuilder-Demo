/**
 * PA Studio, the community in topics on the computer (docs/plan/personal-community-spec.md section 17): the calls of
 * gateway/site/app/forum.php as this computer. Nothing here is sealed: posts and comments are written for every
 * member, and the gateway decides who sees what and what is allowed. This file checks what a screen sends before it
 * leaves the computer, sends pictures the way posts.ts does, and remembers whether the person has chosen a name.
 *
 * Routes (Personal only, while this copy has its account):
 *   GET  /personal/community/forum                        the topics and me (named, role, karma)
 *   GET  /personal/community/forum/posts?topic=&sort=&t=&page=
 *   GET  /personal/community/forum/search?q=&topic=&sort=
 *   POST /personal/community/forum/preview                { link }  the preview of a link, made here (link-preview.ts)
 *   POST /personal/community/forum/posts                  { topic, title, body?, link?, preview?, images? (base64, at most 4), listing?, flair? }
 *                                                         preview: { kind, title, description?, site?, image? (base64, made small) }
 *   GET  /personal/community/forum/posts/:id              the post and its comments
 *   POST /personal/community/forum/posts/:id/:action      edit { body?, link?, preview?, flair? } | delete | comments { body, parent? }
 *   POST /personal/community/forum/comments/:id/:action   edit { body } | delete
 *   POST /personal/community/forum/vote                   { target, value: 1 | 0 | -1 }
 *   POST /personal/community/forum/mod                    { target, action, flair? }   Pothipath's staff, the computer only
 *   GET  /personal/community/forum/people/:handle         a member's karma, posts and comments
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from '../personal/edition.ts'
import { asDevice, asOurs, communityAccount, keepNamed } from './index.ts'
import { GatewayError } from '../cloud/gateway-client.ts'
import { linkPreview } from './link-preview.ts'
import type { GatewayDevice } from '../cloud/index.ts'

export const FORUM_POST_RE = /^thr_[0-9a-f]{24}$/
export const FORUM_COMMENT_RE = /^rpl_[0-9a-f]{24}$/
const TOPIC_RE = /^[a-z][a-z0-9-]{1,29}$/
const FLAIR_RE = /^[a-z][a-z0-9-]{0,29}$/
const HANDLE_RE = /^[a-z][a-z0-9_]{2,29}$/
const LISTING_RE = /^lst_[0-9a-f]{24}$/
const SORTS = ['hot', 'new', 'top']
const SPANS = ['day', 'week', 'month', 'year', 'all']
const MOD_ACTIONS = ['remove', 'restore', 'lock', 'unlock', 'pin', 'unpin', 'flair']
/** a picture as base64 text: what the gateway takes (400 KB of bytes) */
const IMAGE_B64_MAX = 540_000
const IMAGES_MAX = 4

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function forumRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'user', noEnvironment: true } as const
  const guarded = <T>(fn: (ctx: Ctx) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    if (!communityAccount(services)) throw new HttpError(403, 'community_not_joined', 'The community is turned off on this computer.')
    try {
      return await fn(ctx)
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'name_needed') {
        keepNamed(services, false)
        throw new HttpError(403, 'name_needed', e.message)
      }
      if (e instanceof GatewayError && (e.code === 'locked' || e.code === 'too_deep')) throw new HttpError(e.code === 'locked' ? 403 : 400, e.code === 'locked' ? 'denied' : 'invalid', e.message)
      return asOurs(e)
    }
  }
  const bodyOf = (ctx: Ctx): Record<string, unknown> => (isObj(ctx.body) ? ctx.body : {})
  const idOf = (ctx: Ctx, re: RegExp, what: string): string => {
    if (!re.test(ctx.params.id ?? '')) throw new HttpError(404, 'not-found', `There is no such ${what}.`)
    return ctx.params.id!
  }
  const topicOf = (v: unknown): string | null => {
    if (v === undefined || v === null || v === '') return null
    if (typeof v !== 'string' || !TOPIC_RE.test(v)) throw new HttpError(404, 'not-found', 'There is no such topic.')
    return v
  }
  const imageOf = (v: unknown): string => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(v) || v.length > IMAGE_B64_MAX) throw new HttpError(400, 'invalid', 'A picture is a JPEG, PNG or WebP file of at most 400 KB.', 'images')
    return v
  }
  /** a preview the screen sends with a link: checked here, its picture sent first */
  const previewOf = (v: unknown): { kind: string; title: string; description: string; site: string; image: string | null } | undefined => {
    if (v === undefined || v === null) return undefined
    if (!isObj(v) || !['page', 'image', 'video'].includes(v.kind as string)) throw new HttpError(400, 'invalid', 'The link preview cannot be used.', 'link')
    const line = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '')
    return { kind: v.kind as string, title: line(v.title, 300), description: line(v.description, 500), site: line(v.site, 100), image: v.image === undefined || v.image === null || v.image === '' ? null : imageOf(v.image) }
  }
  const sendPreview = async (d: GatewayDevice, pv: NonNullable<ReturnType<typeof previewOf>>) => {
    const image = pv.image ? (await d.client.pfDo<{ upload: string }>('POST', '/v1/pf/uploads', { kind: 'post', data: pv.image })).upload : undefined
    return { kind: pv.kind, title: pv.title, description: pv.description, site: pv.site, ...(image ? { image } : {}) }
  }
  const flairOf = (v: unknown): string | null => {
    if (v === undefined || v === null || v === '') return null
    if (typeof v !== 'string' || !FLAIR_RE.test(v)) throw new HttpError(400, 'invalid', 'There is no such flair.', 'flair')
    return v
  }
  const query = (pairs: [string, string | null][]): string => {
    const q = new URLSearchParams()
    for (const [k, v] of pairs) if (v !== null && v !== '') q.set(k, v)
    const s = q.toString()
    return s ? `?${s}` : ''
  }

  router.add('GET', '/personal/community/forum', guarded(async () => {
    const out = await asDevice(services, (d) => d.client.pfDo<{ topics: unknown[]; me: { named: boolean } }>('GET', '/v1/pf/forum'))
    keepNamed(services, out.me.named)
    return out
  }), opts)

  router.add('GET', '/personal/community/forum/posts', guarded(async (ctx) => {
    const sort = ctx.query.get('sort') ?? 'hot'
    const t = ctx.query.get('t')
    const page = ctx.query.get('page')
    const q = query([
      ['topic', topicOf(ctx.query.get('topic'))], ['sort', SORTS.includes(sort) ? sort : 'hot'],
      ['t', sort === 'top' && t && SPANS.includes(t) ? t : null], ['page', page && /^[0-9]{1,3}$/.test(page) ? page : null],
    ])
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/forum/posts${q}`))
  }), opts)

  router.add('GET', '/personal/community/forum/search', guarded(async (ctx) => {
    const words = (ctx.query.get('q') ?? '').trim().slice(0, 80)
    if (words.length < 2) throw new HttpError(400, 'invalid', 'Type at least 2 characters.', 'q')
    const q = query([['q', words], ['topic', topicOf(ctx.query.get('topic'))], ['sort', ctx.query.get('sort') === 'new' ? 'new' : 'top']])
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/forum/search${q}`))
  }), opts)

  router.add('POST', '/personal/community/forum/preview', guarded(async (ctx) => {
    try {
      return { preview: await linkPreview(bodyOf(ctx).link) }
    } catch (e) {
      throw new HttpError(400, 'invalid', e instanceof Error ? e.message : 'There is no preview of this link.', 'link')
    }
  }), opts)

  router.add('POST', '/personal/community/forum/posts', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const topic = topicOf(b.topic)
    if (!topic) throw new HttpError(400, 'invalid', 'Choose a topic.', 'topic')
    const title = typeof b.title === 'string' ? b.title.trim() : ''
    if (title.length < 3 || title.length > 300) throw new HttpError(400, 'invalid', 'A post needs a title of 3 to 300 characters.', 'title')
    const given = Array.isArray(b.images) ? b.images : []
    if (given.length > IMAGES_MAX) throw new HttpError(400, 'invalid', `A post has at most ${IMAGES_MAX} pictures.`, 'images')
    const images = given.map(imageOf)
    const listing = b.listing === undefined || b.listing === null || b.listing === '' ? undefined : b.listing
    if (listing !== undefined && (typeof listing !== 'string' || !LISTING_RE.test(listing))) throw new HttpError(400, 'invalid', 'The card is one of your own public templates.', 'listing')
    const sent = { topic, title, body: typeof b.body === 'string' ? b.body : '', link: typeof b.link === 'string' ? b.link : undefined, listing, flair: flairOf(b.flair) ?? undefined }
    const preview = sent.link ? previewOf(b.preview) : undefined
    return asDevice(services, async (d) => {
      const uploads: string[] = []
      for (const data of images) uploads.push((await d.client.pfDo<{ upload: string }>('POST', '/v1/pf/uploads', { kind: 'post', data })).upload)
      const pv = preview ? await sendPreview(d, preview) : undefined
      return d.client.pfDo('POST', '/v1/pf/forum/posts', { ...sent, ...(uploads.length ? { images: uploads } : {}), ...(pv ? { preview: pv } : {}) })
    })
  }), opts)

  router.add('GET', '/personal/community/forum/posts/:id', guarded(async (ctx) => {
    const id = idOf(ctx, FORUM_POST_RE, 'post')
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/forum/posts/${id}`))
  }), opts)

  router.add('POST', '/personal/community/forum/posts/:id/:action', guarded(async (ctx) => {
    const id = idOf(ctx, FORUM_POST_RE, 'post')
    const action = ctx.params.action ?? ''
    const b = bodyOf(ctx)
    if (action === 'delete') return asDevice(services, (d) => d.client.pfDo('POST', `/v1/pf/forum/posts/${id}/delete`, {}))
    if (action === 'edit') {
      // only the parts that were sent: a part not named stays as it is
      const sent: Record<string, unknown> = {}
      if ('body' in b) sent.body = typeof b.body === 'string' ? b.body : ''
      if ('link' in b) sent.link = typeof b.link === 'string' ? b.link : null
      if ('flair' in b) sent.flair = flairOf(b.flair) ?? ''
      const preview = typeof sent.link === 'string' && sent.link ? previewOf(b.preview) : undefined
      return asDevice(services, async (d) => d.client.pfDo('POST', `/v1/pf/forum/posts/${id}/edit`, preview ? { ...sent, preview: await sendPreview(d, preview) } : sent))
    }
    if (action === 'comments') {
      const parent = b.parent === undefined || b.parent === null || b.parent === '' ? undefined : b.parent
      if (parent !== undefined && (typeof parent !== 'string' || !FORUM_COMMENT_RE.test(parent))) throw new HttpError(404, 'not-found', 'There is no such comment.')
      const text = typeof b.body === 'string' ? b.body : ''
      if (!text.trim()) throw new HttpError(400, 'invalid', 'Write something first.', 'body')
      return asDevice(services, (d) => d.client.pfDo('POST', `/v1/pf/forum/posts/${id}/comments`, { body: text, ...(parent ? { parent } : {}) }))
    }
    throw new HttpError(404, 'not-found', 'Unknown API route.')
  }), opts)

  router.add('POST', '/personal/community/forum/comments/:id/:action', guarded(async (ctx) => {
    const id = idOf(ctx, FORUM_COMMENT_RE, 'comment')
    const action = ctx.params.action ?? ''
    if (action !== 'edit' && action !== 'delete') throw new HttpError(404, 'not-found', 'Unknown API route.')
    const b = bodyOf(ctx)
    return asDevice(services, (d) => d.client.pfDo('POST', `/v1/pf/forum/comments/${id}/${action}`, action === 'edit' ? { body: typeof b.body === 'string' ? b.body : '' } : {}))
  }), opts)

  router.add('POST', '/personal/community/forum/vote', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const target = typeof b.target === 'string' && (FORUM_POST_RE.test(b.target) || FORUM_COMMENT_RE.test(b.target)) ? b.target : null
    if (!target) throw new HttpError(404, 'not-found', 'There is no such post or comment.')
    if (b.value !== 1 && b.value !== 0 && b.value !== -1) throw new HttpError(400, 'invalid', 'A vote is up, down or none.')
    const value = b.value
    return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/forum/vote', { target, value }))
  }), opts)

  router.add('POST', '/personal/community/forum/mod', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const target = typeof b.target === 'string' && (FORUM_POST_RE.test(b.target) || FORUM_COMMENT_RE.test(b.target)) ? b.target : null
    if (!target) throw new HttpError(404, 'not-found', 'There is no such post or comment.')
    if (typeof b.action !== 'string' || !MOD_ACTIONS.includes(b.action)) throw new HttpError(400, 'invalid', 'Say what to do.')
    const sent = { target, action: b.action, ...(b.action === 'flair' ? { flair: flairOf(b.flair) ?? '' } : {}) }
    return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/forum/mod', sent))
  }), opts)

  router.add('GET', '/personal/community/forum/people/:handle', guarded(async (ctx) => {
    const handle = (ctx.params.handle ?? '').replace(/^@+/, '').toLowerCase()
    if (!HANDLE_RE.test(handle)) throw new HttpError(404, 'not-found', 'There is no such member.')
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/forum/people/${handle}`))
  }), opts)
}
