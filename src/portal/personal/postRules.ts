/**
 * Community (PA Studio), package C6: the rules of posts, pictures and reports as plain functions, with nothing drawn.
 * What stops a post or a comment, when a link may be clicked, how a picture is made small before it is sent, what a
 * report dialog says about each kind of thing, and the sentences of the notices about our decisions after a report.
 * The server decides what is allowed; the screen only checks what the server would refuse anyway.
 */
import type { CommunityEvent, Post, PostPage } from './communityApi'

export { REPORT_MAX, REPORT_MIN, reportProblem } from './shareRules'

/* ------------------------------------------------------------------ a post and a comment */

export const POST_MAX = 2000
export const POST_LINK_MAX = 300
export const COMMENT_MAX = 500

/** only such a string is ever shown as a link that can be clicked: https, no spaces */
export const isHttpsLink = (s: string | null | undefined): s is string => typeof s === 'string' && /^https:\/\/\S+$/.test(s)

/** what stops a post; '' when it can go. The link comes as the person typed it. */
export function postProblem(p: { body: string; link: string }): string {
  const body = p.body.trim().length
  if (body < 1) return 'Write something first.'
  if (body > POST_MAX) return `A post is at most ${POST_MAX} characters.`
  const link = p.link.trim()
  if (!link) return ''
  if (!isHttpsLink(link)) return 'A link starts with https:// and has no spaces.'
  return link.length > POST_LINK_MAX ? `A link is at most ${POST_LINK_MAX} characters.` : ''
}
/** what stops a comment; '' when it can go */
export function commentProblem(body: string): string {
  const n = body.trim().length
  return n < 1 ? 'Write something first.' : n > COMMENT_MAX ? `A comment is at most ${COMMENT_MAX} characters.` : ''
}

/** "Like", "Like (3)"; "Liked (3)" when I like it */
export const likeLabel = (likes: number, liked: boolean): string => `${liked ? 'Liked' : 'Like'}${likes > 0 ? ` (${likes})` : ''}`
export const commentsLabel = (n: number): string => `Comments (${n > 0 ? n : 0})`

/** when something was written: "Just now", "5 min ago", "3 h ago", then the day; '' for no or a broken date */
export function agoText(iso: string | undefined | null, nowMs: number): string {
  if (!iso) return ''
  const d = new Date(iso)
  const t = d.getTime()
  if (Number.isNaN(t)) return ''
  const min = Math.floor((nowMs - t) / 60_000)
  if (min < 1) return 'Just now'
  if (min < 60) return `${min} min ago`
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/** the letters shown where somebody has no photo: "Asha Rao" -> "AR" */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = (w: string | undefined): string => (w ? [...w][0] ?? '' : '')
  const out = words.length > 1 ? first(words[0]) + first(words[words.length - 1]) : first(words[0])
  return out.toUpperCase() || '?'
}

/** the next page under the posts that are shown; a post that is already there is not shown twice */
export function addPage(list: Post[], page: PostPage): Post[] {
  const have = new Set(list.map((p) => p.id))
  return [...list, ...page.posts.filter((p) => !have.has(p.id))]
}
/** where the next page starts: the stamp of the oldest post shown; null when there is none */
export const lastStamp = (list: Pick<Post, 'stamp'>[]): number | null => (list.length ? list[list.length - 1]!.stamp : null)

/* ------------------------------------------------------------------ pictures */

export const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
/** a picture is sent only when it is smaller than this (the server takes 400 KB) */
export const PICTURE_SEND_BYTES = 380 * 1024
/** the long side of a profile photo and of a post's picture, in pixels */
export const PHOTO_SIDE = 512
export const POST_PICTURE_SIDE = 1280

/** the size a picture is drawn at so that its long side is at most `max`; never made larger */
export function fitInside(width: number, height: number, max: number): { width: number; height: number } {
  const w = Number.isFinite(width) && width > 0 ? width : 1
  const h = Number.isFinite(height) && height > 0 ? height : 1
  const by = Math.min(1, max / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * by)), height: Math.max(1, Math.round(h * by)) }
}
/** how a picture is tried, one after the other, until it is small enough: lower quality first, then a smaller side */
export function pictureSteps(maxSide: number): { side: number; quality: number }[] {
  const out: { side: number; quality: number }[] = []
  for (let side = maxSide, n = 0; n < 4 && side >= 64; side = Math.round(side * 0.75), n++) {
    for (const quality of [0.85, 0.75, 0.65, 0.55, 0.45]) out.push({ side, quality })
  }
  return out
}
/** the text after "base64," of a data: address; '' when it is none */
export function dataUrlBase64(url: string): string {
  const m = /^data:[^,]*;base64,([A-Za-z0-9+/]+=*)$/.exec(url)
  return m ? m[1]! : ''
}
/** how many bytes a base64 text stands for */
export function base64Bytes(b64: string): number {
  const n = b64.length
  if (n === 0) return 0
  return Math.floor((n * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0)
}
/** what an <img> shows for a picture of the community; '' when it is not a picture of a type we show */
export function pictureSrc(p: { mime: string; data: string } | null | undefined): string {
  return p && PICTURE_TYPES.includes(p.mime) && /^[A-Za-z0-9+/]+=*$/.test(p.data) ? `data:${p.mime};base64,${p.data}` : ''
}

/* ------------------------------------------------------------------ reports */

export type ReportKind = 'account' | 'post' | 'comment' | 'listing' | 'circle' | 'message'
/** what is reported: `ref` is the handle for an account and the id for the others; a message is named by where it is */
export type ReportTarget =
  | { kind: Exclude<ReportKind, 'message'>; ref: string; name?: string }
  | { kind: 'message'; conversation: string; seq: number; name?: string }

/** the heading of the report dialog; `name`: the person, the template or the Circle */
export function reportTitle(t: Pick<ReportTarget, 'kind' | 'name'>): string {
  if (t.kind === 'post') return t.name ? `Report the post of ${t.name}` : 'Report this post'
  if (t.kind === 'comment') return t.name ? `Report the comment of ${t.name}` : 'Report this comment'
  if (t.kind === 'message') return t.name ? `Report the message of ${t.name}` : 'Report this message'
  return t.name ? `Report ${t.name}` : t.kind === 'account' ? 'Report this person' : t.kind === 'circle' ? 'Report this Circle' : 'Report this template'
}
/** what the report dialog says under its heading */
export function reportNote(kind: ReportKind): string {
  return kind === 'message'
    ? 'We look at reports ourselves. For a message we receive its text, because we cannot read messages otherwise.'
    : 'We look at reports ourselves.'
}
/** what is sent with a report */
export function reportBody(t: ReportTarget, reason: string): Record<string, unknown> {
  return t.kind === 'message' ? { kind: 'message', conversation: t.conversation, seq: t.seq, reason: reason.trim() } : { kind: t.kind, ref: t.ref, reason: reason.trim() }
}

/* ------------------------------------------------------------------ notices */

/** a 'post' notice (somebody commented on my post) names the post, which "Open" shows on the Feed tab; null when it names none */
export const postEvent = (e: CommunityEvent): string | null => (e.kind === 'post' && /^[A-Za-z0-9_-]{1,64}$/.test(e.ref) ? e.ref : null)

const MODERATION_UNKNOWN = 'We made a decision about something of yours after a report.'
const MODERATED: Record<string, string> = { post: 'posts', comment: 'comments', listing: 'public templates', circle: 'Circles', message: 'messages' }
/** a notice about a decision of ours ('moderation-hide-post') as a sentence; null when the notice is about something else */
export function moderationText(ref: string): string | null {
  const m = /^moderation-([a-z]+)-([a-z]+)$/.exec(ref)
  if (!m) return ref.startsWith('moderation-') ? MODERATION_UNKNOWN : null
  const [, action, kind] = m
  if (kind === 'account') return action === 'suspend' ? 'Your account was suspended. Write to support to learn why.' : action === 'unsuspend' ? 'Your account works again.' : MODERATION_UNKNOWN
  const things = MODERATED[kind!]
  if (!things) return MODERATION_UNKNOWN
  if (action === 'hide') return `One of your ${things} was hidden after reports.`
  if (action === 'restore') return `One of your ${things} is shown again.`
  return MODERATION_UNKNOWN
}
