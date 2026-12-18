/**
 * Community (PA Studio), package C6: the rules of posts, pictures and reports as plain functions, with nothing drawn.
 * What stops a post or a comment, when a link may be clicked, how a picture is made small before it is sent, what a
 * report dialog says about each kind of thing, and the sentences of the notices about our decisions after a report.
 * Since the gaps were filled: the people a text mentions ("@handle", drawn as a UI component, the text itself stays
 * text), several pictures, editing, reposting, the notices for a mention and a like, and an appeal.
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

/* ------------------------------------------------------------------ mentions */

/** how many people one text may mention */
export const MENTIONS_MAX = 5
/** an @handle in a text: not inside a word or an address (the same rule as the server's) */
const MENTION_RE = /(?<![A-Za-z0-9_@.])@([A-Za-z][A-Za-z0-9_]{2,29})(?![A-Za-z0-9_])/g
/** the handles a text mentions, each once, in small letters */
export const mentionsOf = (text: string): string[] => [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1]!.toLowerCase()))]
/** a text cut where it mentions somebody: the pieces in order, a piece with `handle` is drawn as a UI component that opens that person */
export function mentionParts(text: string): { text: string; handle?: string }[] {
  const out: { text: string; handle?: string }[] = []
  let at = 0
  for (const m of text.matchAll(MENTION_RE)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) })
    out.push({ text: m[0], handle: m[1]!.toLowerCase() })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at) })
  return out
}
const mentionProblem = (text: string, what: string): string => (mentionsOf(text).length > MENTIONS_MAX ? `A ${what} mentions at most ${MENTIONS_MAX} people.` : '')

/** how many pictures one post may have */
export const POST_PICTURES_MAX = 4

/** what stops a post; '' when it can go. The link comes as the person typed it. `repost`: it may go without words of one's own. */
export function postProblem(p: { body: string; link: string; repost?: boolean }): string {
  const body = p.body.trim().length
  if (body < 1 && !p.repost) return 'Write something first.'
  if (body > POST_MAX) return `A post is at most ${POST_MAX} characters.`
  const mentions = mentionProblem(p.body, 'post')
  if (mentions) return mentions
  const link = p.link.trim()
  if (!link) return ''
  if (!isHttpsLink(link)) return 'A link starts with https:// and has no spaces.'
  return link.length > POST_LINK_MAX ? `A link is at most ${POST_LINK_MAX} characters.` : ''
}
/** what stops a comment; '' when it can go */
export function commentProblem(body: string): string {
  const n = body.trim().length
  return n < 1 ? 'Write something first.' : n > COMMENT_MAX ? `A comment is at most ${COMMENT_MAX} characters.` : mentionProblem(body, 'comment')
}
/** a post may be reposted when it is for everybody and shown; the original of a repost is what gets reposted */
export function repostTarget(p: Pick<Post, 'id' | 'visibility' | 'hidden' | 'repost'>): string | null {
  if (p.hidden) return null
  if (p.repost) return p.repost.available && p.repost.post.visibility === 'public' ? p.repost.post.id : null
  return p.visibility === 'public' ? p.id : null
}
export const REPOST_GONE = 'This post is no longer available.'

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
  // what is in brackets is a note ("Asha (dev)"), and signs are no letters: "PA Studio Test (dev)" -> "PT"
  const bare = name.replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ')
  const words = bare.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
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
/** the long side of a link preview's picture (shown at most about 600 pixels wide) */
export const PREVIEW_PICTURE_SIDE = 960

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

export type ReportKind = 'account' | 'post' | 'comment' | 'listing' | 'circle' | 'message' | 'thread' | 'reply'
/** what is reported: `ref` is the handle for an account and the id for the others; a message is named by where it is */
export type ReportTarget =
  | { kind: Exclude<ReportKind, 'message'>; ref: string; name?: string }
  | { kind: 'message'; conversation: string; seq: number; name?: string }

/** the heading of the report dialog; `name`: the person, the template or the Circle */
export function reportTitle(t: Pick<ReportTarget, 'kind' | 'name'>): string {
  if (t.kind === 'post' || t.kind === 'thread') return t.name ? `Report the post of ${t.name}` : 'Report this post'
  if (t.kind === 'comment' || t.kind === 'reply') return t.name ? `Report the comment of ${t.name}` : 'Report this comment'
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

/**
 * A 'post' notice names its post, which "Open" shows on the Feed tab; null when it names none. The post alone: somebody
 * commented on mine; 'mention:<post>': somebody mentioned me in it or under it; 'like:<post>': somebody liked mine.
 */
export function postEvent(e: CommunityEvent): string | null {
  if (e.kind !== 'post') return null
  const m = /^(?:(?:mention|like):)?([A-Za-z0-9_-]{1,64})$/.exec(e.ref)
  return m ? m[1]! : null
}
/** what a 'post' notice says */
export function postNoticeText(ref: string): string {
  if (ref.startsWith('mention:')) return 'Somebody mentioned you in a post.'
  if (ref.startsWith('like:')) return 'Somebody liked one of your posts.'
  return 'Somebody commented on one of your posts.'
}

const MODERATION_UNKNOWN = 'We made a decision about something of yours after a report.'
const MODERATED: Record<string, string> = { post: 'posts', comment: 'comments', thread: 'posts', reply: 'comments', listing: 'public templates', circle: 'Circles', message: 'messages' }
/** a notice about a decision of ours ('moderation-hide-post') as a sentence; null when the notice is about something else */
export function moderationText(ref: string): string | null {
  const m = /^moderation-([a-z]+)-([a-z]+)$/.exec(ref)
  if (!m) return ref.startsWith('moderation-') ? MODERATION_UNKNOWN : null
  const [, action, kind] = m
  if (kind === 'account') return action === 'suspend' ? 'Your account was suspended. Write to support to learn why.' : action === 'unsuspend' ? 'Your account works again.' : action === 'keep' ? 'We looked at your appeal. Your account stays suspended.' : MODERATION_UNKNOWN
  const things = MODERATED[kind!]
  if (!things) return MODERATION_UNKNOWN
  // the answer to an appeal that changed nothing
  if (action === 'keep') return `We looked at your appeal. One of your ${things} stays hidden.`
  // this notice comes only from a decision of ours (the reports alone send none)
  if (action === 'hide') return `We looked at a report and hid one of your ${things}.`
  if (action === 'restore') return `One of your ${things} is shown again.`
  return MODERATION_UNKNOWN
}

/**
 * The line on my own hidden post. `decided`: we looked at a report and hid it; otherwise enough people reported it
 * and nobody has looked yet.
 */
export const hiddenLine = (decided: boolean): string =>
  decided ? 'We looked at a report and hid this post. Only you see it.' : 'Hidden after reports, until we have looked. Only you see it.'

/* ------------------------------------------------------------------ appeals */

export const APPEAL_MIN = 10
export const APPEAL_MAX = 1000
export type AppealKind = 'account' | 'post' | 'comment' | 'listing' | 'thread' | 'reply'
/** something of mine that was hidden; `appealed`: I said why that is wrong (once per decision); `answered`: we looked at it */
export interface AppealItem { kind: Exclude<AppealKind, 'account'>; ref: string; text: string; appealed: boolean; answered: boolean }
/** what an appeal is about: my account, or one hidden thing of mine */
export type AppealTarget = { kind: 'account' } | { kind: Exclude<AppealKind, 'account'>; ref: string; text?: string }
const APPEALED: Record<AppealKind, string> = { account: 'account', post: 'post', comment: 'comment', listing: 'public template', thread: 'post', reply: 'comment' }
/** what stops an appeal; '' when it can go */
export function appealProblem(text: string): string {
  const n = text.trim().length
  return n < APPEAL_MIN ? `Say why the decision is wrong, in at least ${APPEAL_MIN} characters.` : n > APPEAL_MAX ? `An appeal is at most ${APPEAL_MAX} characters.` : ''
}
export const appealTitle = (kind: AppealKind): string => (kind === 'account' ? 'Appeal the suspension' : `Appeal: your ${APPEALED[kind]} was hidden`)
/** the line for one hidden thing of mine */
export function appealLine(a: Pick<AppealItem, 'kind' | 'appealed' | 'answered'>): string {
  const what = `Your ${APPEALED[a.kind]} was hidden.`
  return a.answered ? `${what} We looked at your appeal and it stays hidden.` : a.appealed ? `${what} Your appeal is with us. We will answer it.` : `${what} You can appeal once.`
}
/** what is sent with an appeal */
export const appealBody = (t: AppealTarget, text: string): Record<string, unknown> => (t.kind === 'account' ? { kind: 'account', text: text.trim() } : { kind: t.kind, ref: t.ref, text: text.trim() })
