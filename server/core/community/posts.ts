/**
 * PA Studio, the community on the computer, package C6: posts, pictures and reports (docs/plan/personal-community-
 * spec.md section 9). Posts are public writing: nothing here is sealed, and the gateway decides who sees what and
 * what is allowed (gateway/site/app/posts.php, moderation.php). This file carries the person's calls there as this
 * computer, and does the two things only this computer can:
 *  - a picture is sent as the bytes the screen made (already made small there); it comes back as data with the type
 *    the gateway found, which the screens show as a data: picture, never as a file or a page;
 *  - a report of a MESSAGE carries the text of that message as this computer opened it, because the gateway cannot
 *    read it. The screen names the message; the text is taken here, so a screen cannot put other words in.
 *
 * Routes (Personal only, after joining the community):
 *   GET  /personal/community/feed[?scope=public][&before=N]
 *   GET  /personal/community/posts?of=handle[&before=N]
 *   POST /personal/community/posts                 { body, link?, listing?, visibility?, image? | images? (base64, at most 4) }
 *                                                  or a repost: { repost: post id, body?, visibility? }
 *   GET  /personal/community/posts/:id             the post and its comments
 *   POST /personal/community/posts/:id/:action     delete, like, unlike, comments { body }, edit { body, link?, visibility? }
 *   POST /personal/community/comments/:id/delete
 *   POST /personal/community/photo                 { image: base64 | null }
 *   GET  /personal/community/pictures/:id          { mime, data }
 *   POST /personal/community/reports               { kind, ref, reason }  |  { kind: 'message', conversation, seq, reason }
 *   GET  /personal/community/appeals               what of mine is hidden now and whether I appealed; { suspended: true } when the account is
 *   POST /personal/community/appeals               { kind: account | post | comment | listing, ref?, text }  (the computer only)
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from '../personal/edition.ts'
import { GatewayError } from '../cloud/gateway-client.ts'
import { asDevice, asOurs, communityAccount, keepPhoto } from './index.ts'
import { openContent } from './conversations.ts'
import { messageAt } from './share.ts'

const POST_RE = /^pst_[0-9a-f]{24}$/
const COMMENT_RE = /^cmt_[0-9a-f]{24}$/
const UPLOAD_RE = /^upl_[0-9a-f]{24}$/
const CONV_RE = /^cnv_[0-9a-f]{24}$/
const HANDLE_RE = /^[a-z][a-z0-9_]{2,29}$/
const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp']
/** a picture as base64 text: what the gateway takes (400 KB of bytes) */
const IMAGE_B64_MAX = 540_000
const REPORT_KINDS = ['account', 'post', 'comment', 'listing', 'circle', 'thread', 'reply']
const APPEAL_KINDS = ['account', 'post', 'comment', 'listing', 'thread', 'reply']
const APPEAL_REF_RE = /^(pst|cmt|lst|thr|rpl)_[0-9a-f]{24}$/
/** the pictures of one post */
const IMAGES_MAX = 4
/** pictures already fetched in this run (a picture never changes under its id) */
const PICTURES_KEPT = 200
const pictures = new WeakMap<object, Map<string, { mime: string; data: string }>>()

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function postRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'user', noEnvironment: true } as const
  const guarded = <T>(fn: (ctx: Ctx, account: string) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const a = communityAccount(services)
    if (!a) throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    try {
      return await fn(ctx, a.id)
    } catch (e) {
      return asOurs(e)
    }
  }
  const bodyOf = (ctx: Ctx): Record<string, unknown> => (isObj(ctx.body) ? ctx.body : {})
  const page = (ctx: Ctx): string => {
    const before = ctx.query.get('before')
    return before !== null && /^[0-9]{1,15}$/.test(before) ? `before=${before}` : ''
  }
  const imageOf = (v: unknown): string => {
    if (typeof v !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(v) || v.length > IMAGE_B64_MAX) throw new HttpError(400, 'invalid', 'A picture is a JPEG, PNG or WebP file of at most 400 KB.', 'image')
    return v
  }
  const idOf = (ctx: Ctx, re: RegExp, what: string): string => {
    if (!re.test(ctx.params.id ?? '')) throw new HttpError(404, 'not-found', `There is no such ${what}.`)
    return ctx.params.id!
  }

  router.add('GET', '/personal/community/feed', guarded(async (ctx) => {
    const q = [ctx.query.get('scope') === 'public' ? 'scope=public' : '', page(ctx)].filter(Boolean).join('&')
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/feed${q ? `?${q}` : ''}`))
  }), opts)

  router.add('GET', '/personal/community/posts', guarded(async (ctx) => {
    const of = (ctx.query.get('of') ?? '').replace(/^@+/, '').toLowerCase()
    if (!HANDLE_RE.test(of)) throw new HttpError(404, 'not-found', 'There is no such person.')
    const p = page(ctx)
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/posts?of=${of}${p ? `&${p}` : ''}`))
  }), opts)

  router.add('POST', '/personal/community/posts', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    if (b.repost !== undefined && b.repost !== null && b.repost !== '') {
      if (typeof b.repost !== 'string' || !POST_RE.test(b.repost)) throw new HttpError(404, 'not-found', 'There is no such post.')
      const repost = b.repost
      return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/posts', { repost, body: typeof b.body === 'string' ? b.body : '', visibility: b.visibility }))
    }
    // one picture the old way, or several
    const given = Array.isArray(b.images) ? b.images : b.image === undefined || b.image === null || b.image === '' ? [] : [b.image]
    if (given.length > IMAGES_MAX) throw new HttpError(400, 'invalid', `A post has at most ${IMAGES_MAX} pictures.`, 'images')
    const images = given.map(imageOf)
    return asDevice(services, async (d) => {
      const uploads: string[] = []
      for (const data of images) uploads.push((await d.client.pfDo<{ upload: string }>('POST', '/v1/pf/uploads', { kind: 'post', data })).upload)
      return d.client.pfDo('POST', '/v1/pf/posts', { body: b.body, link: b.link, listing: b.listing, visibility: b.visibility, ...(uploads.length ? { images: uploads } : {}) })
    })
  }), opts)

  router.add('GET', '/personal/community/posts/:id', guarded(async (ctx) => {
    const id = idOf(ctx, POST_RE, 'post')
    return asDevice(services, (d) => d.client.pfDo('GET', `/v1/pf/posts/${id}`))
  }), opts)

  router.add('POST', '/personal/community/posts/:id/:action', guarded(async (ctx) => {
    const id = idOf(ctx, POST_RE, 'post')
    const action = ctx.params.action ?? ''
    if (!['delete', 'like', 'unlike', 'comments', 'edit'].includes(action)) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const b = bodyOf(ctx)
    // an edit changes the words, the link and who sees it; a link that is not named stays
    const sent = action === 'comments' ? { body: b.body } : action === 'edit' ? { body: b.body, ...('link' in b ? { link: b.link } : {}), ...(b.visibility === undefined ? {} : { visibility: b.visibility }) } : {}
    return asDevice(services, (d) => d.client.pfDo('POST', `/v1/pf/posts/${id}/${action}`, sent))
  }), opts)

  router.add('POST', '/personal/community/comments/:id/delete', guarded(async (ctx) => {
    const id = idOf(ctx, COMMENT_RE, 'comment')
    return asDevice(services, (d) => d.client.pfDo('POST', `/v1/pf/comments/${id}/delete`))
  }), opts)

  router.add('POST', '/personal/community/photo', guarded(async (ctx) => {
    const raw = bodyOf(ctx).image
    const image = raw === null || raw === undefined || raw === '' ? null : imageOf(raw)
    return asDevice(services, async (d) => {
      const upload = image ? (await d.client.pfDo<{ upload: string }>('POST', '/v1/pf/uploads', { kind: 'photo', data: image })).upload : null
      const out = await d.client.pfDo<{ photo: string | null }>('POST', '/v1/pf/photo', { upload })
      keepPhoto(services, out.photo)
      return out
    })
  }), opts)

  router.add('GET', '/personal/community/pictures/:id', guarded(async (ctx) => {
    const id = idOf(ctx, UPLOAD_RE, 'picture')
    let kept = pictures.get(services)
    if (!kept) pictures.set(services, kept = new Map())
    const have = kept.get(id)
    if (have) return have
    const got = await asDevice(services, (d) => d.client.pfDo<{ mime: string; data: string }>('GET', `/v1/pf/uploads/${id}`))
    // only what a picture can be is ever handed to a screen
    if (!IMAGE_MIMES.includes(got.mime) || typeof got.data !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(got.data)) throw new HttpError(404, 'not-found', 'There is no such picture.')
    const pic = { mime: got.mime, data: got.data }
    if (kept.size >= PICTURES_KEPT) kept.delete(kept.keys().next().value as string)
    kept.set(id, pic)
    return pic
  }), opts)

  router.add('POST', '/personal/community/reports', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const reason = typeof b.reason === 'string' ? b.reason.trim() : ''
    if (reason.length < 5 || reason.length > 300) throw new HttpError(400, 'invalid', 'Say in a few words what is wrong with it (5 to 300 characters).', 'reason')
    if (b.kind === 'message') {
      const conversation = typeof b.conversation === 'string' && CONV_RE.test(b.conversation) ? b.conversation : null
      const seq = Number.isSafeInteger(b.seq) && (b.seq as number) > 0 ? b.seq as number : null
      if (!conversation || !seq) throw new HttpError(404, 'not-found', 'There is no such message.')
      // the words of the message are taken here, as this computer opens them: the gateway cannot read them
      const { m, d } = await messageAt(services, conversation, seq)
      let evidence: string
      try {
        const c = await openContent(services, d, conversation, m)
        evidence = [typeof c.t === 'string' ? c.t : '', c.task ? `Task: ${c.task.title}\n${c.task.details}` : '', c.asset ? `Shared: ${c.asset.name} (${c.asset.kind})\n${c.asset.description}` : ''].filter(Boolean).join('\n').slice(0, 4000)
      } catch {
        throw new HttpError(409, 'conflict', 'This message cannot be opened on this computer, so it cannot be sent with a report.')
      }
      return asDevice(services, (dd) => dd.client.pfDo('POST', '/v1/pf/reports', { kind: 'message', ref: `${conversation}:${seq}`, reason, evidence: evidence || '(empty message)' }))
    }
    if (!REPORT_KINDS.includes(b.kind as string) || typeof b.ref !== 'string' || !b.ref || b.ref.length > 80) throw new HttpError(400, 'invalid', 'Say what the report is about.')
    return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/reports', { kind: b.kind, ref: b.ref, reason }))
  }), opts)

  // what of mine was hidden. A suspended account is refused every read: that refusal is the answer here.
  router.add('GET', '/personal/community/appeals', guarded(async () => {
    try {
      const got = await asDevice(services, (d) => d.client.pfDo<{ appeals: unknown[] }>('GET', '/v1/pf/appeals'))
      return { suspended: false, appeals: got.appeals }
    } catch (e) {
      if (e instanceof GatewayError && e.code === 'account_suspended') return { suspended: true, appeals: [] }
      throw e
    }
  }), opts)

  router.add('POST', '/personal/community/appeals', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (text.length < 10 || text.length > 1000) throw new HttpError(400, 'invalid', 'Say why the decision is wrong, in 10 to 1000 characters.', 'text')
    if (!APPEAL_KINDS.includes(b.kind as string)) throw new HttpError(400, 'invalid', 'Say what the appeal is about.')
    if (b.kind === 'account') return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/appeals', { kind: 'account', text }))
    if (typeof b.ref !== 'string' || !APPEAL_REF_RE.test(b.ref)) throw new HttpError(404, 'not-found', 'There is nothing like that to appeal.')
    return asDevice(services, (d) => d.client.pfDo('POST', '/v1/pf/appeals', { kind: b.kind, ref: b.ref, text }))
  }), opts)
}
