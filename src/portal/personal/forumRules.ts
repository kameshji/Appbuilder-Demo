/**
 * Community (PA Studio), revision 3: the rules of the topics' screens (docs/plan/personal-community-spec.md section 17),
 * pure so they are tested without a page. The gateway decides what is allowed (gateway/site/app/forum.php); these
 * rules only keep the screens honest: the comment tree, votes shown at once, flairs a person may set, the notices.
 */
import type { CommunityEvent } from './communityApi'

/* ------------------------------------------------------------------ what the gateway answers */

export type FlairBy = 'writer' | 'staff'
export interface Flair { id: string; label: string; by: FlairBy }
export interface Topic { id: string; name: string; about: string; staffOnly: boolean; archived: boolean; flairs: Flair[] }
export interface ForumMe { named: boolean; role: 'admin' | 'mod' | null; karma: { post: number; comment: number } }
export interface ForumBy { handle: string; name: string; photo: string | null; staff?: true }
export type Vote = 1 | 0 | -1
export interface ForumPost {
  id: string; topic: string; title: string; by: ForumBy | null; body: string; link: string | null; images: string[]
  listing: { id: string; name: string; kind: string } | null; flair: string | null; score: number; myVote: Vote; comments: number
  pinned: boolean; locked: boolean; at: string; edited: string | null; mine: boolean; deleted?: true; removed?: true; hidden?: true
  /** the preview of the link, made on the writer's computer (older gateways send none) */
  preview?: ForumPreview | null
}
/** a link's preview as the gateway keeps it: the picture is one of the writer's pictures (an upload id) */
export interface ForumPreview {
  kind: 'page' | 'image' | 'video'; title: string; description: string; site: string; image: string | null
  video: { provider: 'youtube' | 'vimeo'; id: string } | null
}
export interface ForumComment {
  id: string; parent: string | null; depth: number; by: ForumBy | null; body: string; score: number; myVote: Vote; at: string; edited: string | null; mine: boolean
  deleted?: true; removed?: true; hidden?: true; blocked?: true
}
export interface ForumPage { posts: ForumPost[]; more: boolean; page: number; sort: Sort; t?: Span }
export interface ForumMember {
  handle: string; name: string; headline: string; photo: string | null; since: string; self: boolean; relation: 'connected' | 'incoming' | 'outgoing' | 'none' | 'self'
  named: boolean; role: 'admin' | 'mod' | null; karma: { post: number; comment: number }; staff?: true
}
export interface MemberComment { id: string; post: string; title: string; topic: string; body: string; score: number; at: string; hidden?: true }

/* ------------------------------------------------------------------ sorting */

export type Sort = 'hot' | 'new' | 'top'
export type Span = 'day' | 'week' | 'month' | 'year' | 'all'
export type CommentSort = 'best' | 'new' | 'old'
export const SORTS: { value: Sort; label: string }[] = [{ value: 'hot', label: 'Hot' }, { value: 'new', label: 'New' }, { value: 'top', label: 'Top' }]
export const SPANS: { value: Span; label: string }[] = [
  { value: 'day', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' }, { value: 'year', label: 'This year' }, { value: 'all', label: 'All time' },
]
export const COMMENT_SORTS: { value: CommentSort; label: string }[] = [{ value: 'best', label: 'Best' }, { value: 'new', label: 'New' }, { value: 'old', label: 'Old' }]

/* ------------------------------------------------------------------ limits (the gateway's, said early) */

export const TITLE_MIN = 3
export const TITLE_MAX = 300
export const BODY_MAX = 10_000
export const FORUM_COMMENT_MAX = 4000
/** comments go 8 levels deep (0 to 7) */
export const DEPTH_MAX = 8

export function titleProblem(title: string): string {
  const t = title.trim().replace(/\s+/g, ' ')
  if (t.length < TITLE_MIN) return 'Give the post a title (at least 3 characters).'
  if (t.length > TITLE_MAX) return `A title is at most ${TITLE_MAX} characters.`
  return ''
}
export function forumBodyProblem(body: string): string {
  return body.length > BODY_MAX ? 'The text is at most 10,000 characters.' : ''
}
export function forumCommentProblem(body: string): string {
  if (!body.trim()) return 'Write something first.'
  if (body.length > FORUM_COMMENT_MAX) return 'A comment is at most 4,000 characters.'
  return ''
}
/** whether a comment at this depth can still be answered (deeper, the screen offers to answer higher up) */
export const canAnswer = (depth: number): boolean => depth + 1 < DEPTH_MAX

/* ------------------------------------------------------------------ votes */

/** the vote after pressing an arrow: the same arrow again takes the vote back */
export const nextVote = (current: Vote, pressed: 1 | -1): Vote => (current === pressed ? 0 : pressed)
/** the score shown at once, before the gateway answers */
export const scoreAfter = (score: number, from: Vote, to: Vote): number => score - from + to
/** a score as people read it: 999, 1.2k, 12k */
export function scoreText(n: number): string {
  const a = Math.abs(n)
  if (a < 1000) return String(n)
  const k = a < 10_000 ? (Math.floor(a / 100) / 10).toFixed(1).replace(/\.0$/, '') : String(Math.floor(a / 1000))
  return `${n < 0 ? '-' : ''}${k}k`
}
export const karmaText = (k: { post: number; comment: number }): string => `${scoreText(k.post + k.comment)} karma`

/* ------------------------------------------------------------------ flairs and topics */

export const topicOf = (topics: Topic[], id: string): Topic | undefined => topics.find((t) => t.id === id)
export const flairOf = (topics: Topic[], topic: string, flair: string | null): Flair | null => (flair ? topicOf(topics, topic)?.flairs.find((f) => f.id === flair) ?? null : null)
/** the flairs a person may choose in a topic: the writer's ones, and every one for staff */
export const flairsFor = (topic: Topic | undefined, staff: boolean): Flair[] => (topic ? topic.flairs.filter((f) => staff || f.by === 'writer') : [])
/** the topics a person may post in: not archived; Announcements only for staff */
export const postableTopics = (topics: Topic[], staff: boolean): Topic[] => topics.filter((t) => !t.archived && (staff || !t.staffOnly))
/** the writer may change the flair unless staff set one only staff set */
export const writerMayChangeFlair = (topics: Topic[], p: Pick<ForumPost, 'topic' | 'flair'>, staff: boolean): boolean => staff || flairOf(topics, p.topic, p.flair)?.by !== 'staff'

/** what a post carries, for its small mark in a list */
export function postKind(p: Pick<ForumPost, 'images' | 'link' | 'listing'>): 'pictures' | 'link' | 'template' | 'text' {
  if (p.images.length) return 'pictures'
  if (p.listing) return 'template'
  if (p.link) return 'link'
  return 'text'
}
/** the first words of a body for a list: one paragraph, at most `max` characters */
export function excerpt(body: string, max = 220): string {
  const one = body.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one
}

/* ------------------------------------------------------------------ the comment tree */

export interface CommentNode { comment: ForumComment; children: CommentNode[] }

function compare(sort: CommentSort): (a: ForumComment, b: ForumComment) => number {
  const at = (c: ForumComment) => Date.parse(c.at) || 0
  if (sort === 'new') return (a, b) => at(b) - at(a) || a.id.localeCompare(b.id)
  if (sort === 'old') return (a, b) => at(a) - at(b) || a.id.localeCompare(b.id)
  // best: the score, then the older first (it had the time to be read)
  return (a, b) => b.score - a.score || at(a) - at(b) || a.id.localeCompare(b.id)
}

/**
 * The comments as a tree, each level sorted. A comment whose parent is not in the list (the gateway sends at most 500)
 * stands at the top level, so nothing is lost. A placeholder without answers ([deleted], [removed]) is left out.
 */
export function commentTree(comments: ForumComment[], sort: CommentSort): CommentNode[] {
  const ids = new Set(comments.map((c) => c.id))
  const kids = new Map<string | null, ForumComment[]>()
  for (const c of comments) {
    const p = c.parent && ids.has(c.parent) ? c.parent : null
    const list = kids.get(p) ?? []
    list.push(c)
    kids.set(p, list)
  }
  const cmp = compare(sort)
  const build = (parent: string | null, seen: Set<string>): CommentNode[] => (kids.get(parent) ?? [])
    .filter((c) => !seen.has(c.id))
    .sort(cmp)
    .map((c) => ({ comment: c, children: build(c.id, new Set(seen).add(c.id)) }))
    .filter((n) => !(isPlaceholder(n.comment) && n.children.length === 0))
  return build(null, new Set())
}
/** a comment shown without its words: deleted, removed (for others), or by somebody I blocked */
export const isPlaceholder = (c: Pick<ForumComment, 'deleted' | 'removed' | 'blocked' | 'mine'>): boolean => !!c.deleted || (!!c.removed && !c.mine) || !!c.blocked
/** the words a placeholder shows */
export function placeholderText(c: Pick<ForumComment, 'deleted' | 'removed' | 'blocked'>): string {
  if (c.deleted) return '[deleted]'
  if (c.blocked) return 'Hidden: you blocked this person.'
  return '[removed]'
}
/** how many comments are under a node (to say what a folded branch hides) */
export const countUnder = (n: CommentNode): number => n.children.reduce((s, c) => s + 1 + countUnder(c), 0)

/** a comment's score changed (a vote): the list with that one replaced */
export const withComment = (list: ForumComment[], id: string, change: Partial<ForumComment>): ForumComment[] => list.map((c) => (c.id === id ? { ...c, ...change } : c))

/* ------------------------------------------------------------------ the line on one's own post */

/** the line on a post of mine that others do not see, or null */
export function ownStateLine(p: Pick<ForumPost, 'removed' | 'hidden' | 'mine'>): string | null {
  if (!p.mine) return null
  if (p.removed) return 'Removed by the moderators. Only you see it.'
  if (p.hidden) return 'Hidden after reports, until we have looked. Only you see it.'
  return null
}

/* ------------------------------------------------------------------ notices */

/** a 'forum' notice: an answer in a post ('reply:thr_...'), or a decision of the moderators ('removed:...', 'restored:...') */
export function forumEvent(e: CommunityEvent): { what: 'reply' | 'removed' | 'restored'; post: string | null } | null {
  if (e.kind !== 'forum') return null
  const m = /^(reply|removed|restored):((thr|rpl)_[0-9a-f]{24})$/.exec(e.ref)
  if (!m) return null
  return { what: m[1] as 'reply' | 'removed' | 'restored', post: m[3] === 'thr' ? m[2]! : null }
}
export function forumNoticeText(e: CommunityEvent): string {
  const f = forumEvent(e)
  if (!f) return 'Something new in the community.'
  if (f.what === 'reply') return 'New comments under a post you wrote or answered.'
  const thing = f.post ? 'post' : 'comment'
  return f.what === 'removed' ? `The moderators removed one of your ${thing}s.` : `One of your ${thing}s is shown again.`
}

/* ------------------------------------------------------------------ how one appears */

/** an account the computer made by itself has a handle like this: the person has not chosen one */
export const AUTO_HANDLE_RE = /^member_[a-z0-9]{6}$/
/** what leaves this computer, said as facts on the first card and in Profile */
export const LEAVES_THE_COMPUTER = [
  'Your display name and handle.',
  'What you post, comment, vote and report in the community.',
  'Your profile and pictures, if you add them.',
]
export const STAYS_HERE = 'Nothing else leaves this computer: no app, table, row, file, note, contact, bill or password. A template goes only when you attach one of your own public templates to a post.'
