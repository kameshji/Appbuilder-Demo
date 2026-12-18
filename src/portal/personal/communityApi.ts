/**
 * Community (PA Studio): what the Community page knows without drawing anything. The shapes this computer's own
 * server answers with (server/core/community), the calls to it, and the small rules of the page as plain functions:
 * handles, the join form, the profile's skills and links, what a notice says, what one may do with a person.
 * Conversations (package C3) have their shapes and calls here; their rules are in communityChat. Circles (package
 * C4) have their shapes and calls here too; their rules are in circleRules. Working together (package C5: tasks,
 * shared templates, public templates) has its shapes and calls here; its rules are in shareRules. Posts, pictures and
 * reports (package C6) have their shapes and calls here; their rules are in postRules. Every call takes the one way
 * of communityTransport (package C7: the computer, or the phone app away from home).
 */
import type { OwnTemplate } from '@/templates/own'
import { communityCall } from './communityTransport'
import { appealBody, moderationText, postNoticeText, reportBody, type AppealItem, type AppealTarget, type ReportTarget } from './postRules'
import { forumNoticeText, type ForumComment, type ForumMe, type ForumMember, type ForumPage, type ForumPost, type MemberComment, type Sort, type Span, type Topic, type Vote } from './forumRules'

/* ------------------------------------------------------------------ shapes */

export type Visibility = 'public' | 'connections'
export type ProfilePart = 'about' | 'skills' | 'links'
export interface CommunityAccount { id: string; handle: string; name: string; headline: string; status: string }
export interface CommunityProfile { /** the id of the profile photo, or none */ photo?: string | null; about: string; skills: string[]; links: string[]; listed: boolean; visibility: Record<ProfilePart, Visibility> }
export interface CommunityEvent { seq: number; kind: string; ref: string; at: string }
export interface CommunityView {
  available: boolean
  joined: boolean
  account: CommunityAccount | null
  profile?: CommunityProfile | null
  pending: boolean
  /** the doorbell is live: the server learns of new things at once (docs/plan/community-realtime.md) */
  live?: boolean
  events: CommunityEvent[]
  lastCheck: { at: string; error: string | null } | null
  /** false: the account was made by this computer and has no chosen name yet; null when there is no account */
  named?: boolean | null
  /** the person turned the community off on this computer */
  off?: boolean
}
export interface ProfileInput { name: string; headline: string; about: string; skills: string[]; links: string[]; visibility: Record<ProfilePart, Visibility>; listed: boolean }

/** how somebody stands to me: 'incoming' they asked me, 'outgoing' I asked them */
export type Relation = 'connected' | 'incoming' | 'outgoing' | 'none' | 'self'
export interface PersonCard { handle: string; name: string; headline: string; relation: Relation }
export interface Person extends PersonCard { photo?: string | null; about: string; skills: string[]; links: string[]; since?: string; note?: string }
export interface FoundPeople { people: PersonCard[]; more: boolean }
export interface ConnectionLists {
  connections: (PersonCard & { since: string })[]
  incoming: (PersonCard & { note: string; at: string })[]
  outgoing: (PersonCard & { at: string })[]
}
export interface BlockedPerson { handle: string; name: string; at: string }

/** one message as this computer's server hands it over: `text` is plain text, null when deleted or not readable here */
export interface Msg {
  seq: number; mine: boolean; /** the account that wrote it; a channel of a Circle shows the name */ sender?: string; text: string | null; at: string; deleted: boolean; unreadable?: true
  /** changed by its writer after it was sent: when */
  edited?: string
  /** a task or a shared template is a message of its kind, drawn as a card */
  kind?: 'text' | 'task' | 'asset'; task?: MsgTask; asset?: MsgAsset
}
export type TaskStatus = 'open' | 'done' | 'declined' | 'cancelled'
/** `assignee`: the account the task is for; `due`: a moment (ISO) or null */
export interface MsgTask { title: string; details: string; due: string | null; assignee: string; status: TaskStatus }
/** one of the sender's templates, sealed: what it is and what it carries */
export interface MsgAsset { name: string; kind: string; description: string; contains: string[]; bytes: number; package: string; /** 'member': shared to use while a member of the Circle, not to keep */ term?: ShareTerm }
/** how a template shared into a Circle's channel may be used: kept ('copy'), or only while a member of that Circle */
export type ShareTerm = 'copy' | 'member'
export interface Peer { handle: string; name: string; headline: string }
/** a conversation in the list; `open` (false: no longer connected) only when the server says it */
export interface ListedConversation { id: string; with: Peer; unread: number; lastSeq: number; readSeq: number; lastAt: string; last: Msg | null; open?: boolean; /** no notice for new messages here */ muted?: boolean }
/** a conversation that is being looked at; `locked`: this computer cannot open its messages yet */
export interface OpenConversation { id: string; with: Peer; open: boolean; lastSeq: number; readSeq: number; locked: boolean; muted?: boolean }
/**
 * A read of messages also says how the conversation stands: `rev` counts its edits and deletions (handed back with the
 * next read, which then brings what changed since in `changed`); `peerRead`: how far the other person of a direct
 * message has read (null in a channel); `muted`; `editMs`: how long after sending a message may be changed.
 */
export interface MessagePage { messages: Msg[]; more: boolean; rev?: number; changed?: Msg[]; peerRead?: number | null; muted?: boolean; editMs?: number; /** the doorbell is live (docs/plan/community-realtime.md) */ live?: boolean }
/** a device and its code, for two people to compare; `here`: this computer; `isNew`: not there when I last said "Seen" */
export interface DeviceLine { id: string; code: string; here?: boolean; isNew?: boolean }
export interface DeviceCodes { kind: string; mine: DeviceLine[]; theirs: DeviceLine[] }

/** a Circle: a group of people with channels; a channel is a conversation of the members */
export type CircleVisibility = 'private' | 'listed'
export type CircleRole = 'owner' | 'admin' | 'member'
/** who may invite: only admins (and the owner), or every member */
export type CircleInvite = 'admins' | 'members'
export type CircleState = 'member' | 'invited' | 'requested' | null
export interface CircleCard { id: string; name: string; about: string; visibility: CircleVisibility; members: number; /** read only: nothing is written, nobody joins */ archived?: boolean }
export interface MyCircle extends CircleCard { role: CircleRole; unread: number }
export interface CircleInvitation extends CircleCard { by: { handle: string; name: string } | null }
export interface CircleLists { circles: MyCircle[]; invitations: CircleInvitation[]; requests: CircleCard[]; limits: { join: number; own: number; members: number } }
export interface FoundCircle extends CircleCard { state: CircleState }
export interface CirclePerson { id: string; handle: string; name: string; headline: string; role: CircleRole; since: string }
/** `post`: who writes ('admins': announcements); `open`: I may write there now */
/** 'tasks': the channel takes tasks only and shows as a task list */
export type ChannelType = 'chat' | 'tasks'
/** an invitation code that still works; the code itself is shown once, when it is made */
export interface CircleCode { id: string; createdAt: string; expiresAt: string; uses: number; used: number; by: { handle: string; name: string } | null }
export interface NewCircleCode { id: string; code: string; expiresAt: string; uses: number }
export interface CircleChannel { id: string; name: string; post: 'everyone' | 'admins'; type?: ChannelType; archived: boolean; lastSeq: number; readSeq: number; unread: number; lastAt: string; open: boolean }
/** a Circle as its members see it; `invited`, `requested` and `banned` only for admins and the owner */
export interface CircleFull extends CircleCard {
  invite: CircleInvite
  /** whoever joins with a code waits for an admin */
  approval?: boolean
  /** the open invitation codes, for admins */
  codes?: CircleCode[]
  createdAt: string
  memberLimit: number
  me: { state: 'member'; role: CircleRole; canInvite: boolean }
  people: CirclePerson[]
  channels: CircleChannel[]
  invited?: CirclePerson[]
  requested?: CirclePerson[]
  banned?: CirclePerson[]
}
/** a Circle as somebody sees it who is invited, or who found it listed */
export interface CircleBrief extends CircleCard { me: { state: 'invited' | 'requested' | null } }
export interface CircleInput { name: string; about: string; visibility: CircleVisibility; invite: CircleInvite; approval?: boolean }

/** a task for me (`mine`) or from me, as the Tasks tab lists it; `localTask`: the task in my own Tasks it became */
export interface SharedTask {
  conversation: string; seq: number; status: TaskStatus; updatedAt: string; mine: boolean
  from: { handle: string; name: string }; to: { handle: string; name: string }
  title: string; details: string; due: string | null; unreadable?: true; localTask: string | null
}
/** a template somebody made public */
export interface Listing { id: string; kind: string; name: string; summary: string; bytes: number; installs: number; updatedAt: string; by: { handle: string; name: string } }
/** one of my own public templates; 'hidden': enough people reported it, or (`decided`) we looked at a report and hid it */
export interface MyListing { id: string; status: 'listed' | 'hidden'; decided?: true; installs: number; kind?: string; name?: string; summary?: string; bytes?: number; updatedAt?: string }
/** where one of my templates stands; a template without an entry is private */
export interface TemplateSharing { listing: MyListing | null; shared: number }
/** `limit`: how many templates my plan lets me make public */
export interface Sharing {
  templates: Record<string, TemplateSharing>; listings: MyListing[]; limit: number
  /** templates I took to use while a member of a Circle */
  terms?: Record<string, { circle: string; circleName: string; from: string }>
  /** lines about templates that were removed because I am no longer in their Circle */
  notices?: { at: string; text: string }[]
}

/** who wrote a post or a comment; `photo`: the id of their picture, or none */
export interface PostBy { handle: string; name: string; photo: string | null }
/** `stamp`: where the next page starts; `hidden`: only on my own post that is hidden; `decided`: we looked and hid it (without it, the reports alone did) */
export interface Post {
  id: string; by: PostBy; body: string; link: string | null; listing: { id: string; name: string; kind: string } | null; image: string | null
  visibility: Visibility; likes: number; liked: boolean; comments: number; at: string; stamp: number; mine: boolean; hidden?: true; decided?: true
  /** all its pictures (at most 4; `image` is the first); `edited`: when its writer changed it, or none */
  images?: string[]; edited?: string | null
  /** a repost carries the post it points at, or the word that this one is no longer available */
  repost?: { available: true; post: Post } | { available: false }
}
export interface PostComment { id: string; by: PostBy; body: string; at: string; mine: boolean; canDelete: boolean }
export interface PostPage { posts: Post[]; more: boolean }
/** 'known': my posts and those of my connections; 'public': the newest public posts */
export type FeedScope = 'known' | 'public'
/** `image`: the bytes of a small JPEG, PNG or WebP as base64; `listing`: one of my own public templates */
export interface PostInput { body: string; link?: string; listing?: string; visibility: Visibility; image?: string; /** up to 4 pictures */ images?: string[]; /** the public post this one reposts */ repost?: string }
export interface Picture { mime: string; data: string }

/* ------------------------------------------------------------------ calls */

/** every call goes one way (communityTransport): to the computer, or through the phone app away from home. Paths are the part after /personal/community. */
const AT = ''
const one = (handle: string) => encodeURIComponent(handle)

export const fetchView = () => communityCall<CommunityView>('GET', AT)
export const joinCommunity = (handle: string, name: string, headline: string) => communityCall<CommunityView>('POST', `${AT}/join`, { handle, name, headline })
/** turns the community on again after it was turned off here */
export const turnCommunityOn = () => communityCall<CommunityView>('POST', `${AT}/on`, {})
/** how one appears: the name always, the handle only while it is the one the computer made */
export const chooseName = (name: string, handle?: string) => communityCall<CommunityView>('POST', `${AT}/name`, handle ? { name, handle } : { name })
export const checkNow = () => communityCall<CommunityView>('POST', `${AT}/check`, {})
export const leaveCommunity = () => communityCall<CommunityView>('DELETE', AT)
export const saveProfile = (p: ProfileInput) => communityCall<CommunityView>('POST', `${AT}/profile`, p)
export const findPeople = (q: string) => communityCall<FoundPeople>('GET', `${AT}/people?q=${encodeURIComponent(q)}`)
export const fetchPerson = (handle: string) => communityCall<{ person: Person }>('GET', `${AT}/people/${one(handle)}`)
export const fetchConnections = () => communityCall<ConnectionLists>('GET', `${AT}/connections`)
export const askToConnect = (handle: string, note: string) => communityCall<{ relation: Relation }>('POST', `${AT}/connections`, note ? { handle, note } : { handle })
export const answerConnection = (what: 'accept' | 'ignore' | 'remove', handle: string) => communityCall<{ relation: Relation }>('POST', `${AT}/connections/${what}`, { handle })
export const fetchBlocked = () => communityCall<{ blocked: BlockedPerson[] }>('GET', `${AT}/blocks`)
export const blockPerson = (handle: string) => communityCall<unknown>('POST', `${AT}/blocks`, { handle })
export const unblockPerson = (handle: string) => communityCall<unknown>('POST', `${AT}/blocks/remove`, { handle })

const talk = (id: string) => `${AT}/conversations/${encodeURIComponent(id)}`
export const fetchConversations = () => communityCall<{ conversations: ListedConversation[] }>('GET', `${AT}/conversations`)
export const openConversation = (handle: string) => communityCall<{ conversation: OpenConversation }>('POST', `${AT}/conversations`, { handle })
/** `after`: what came since that message (oldest first); `before`: the page of history in front of that message */
export const fetchMessages = (id: string, from: { after: number; rev?: number } | { before: number }) => communityCall<MessagePage>('GET', `${talk(id)}/messages?${'after' in from ? `after=${from.after}${from.rev === undefined ? '' : `&rev=${from.rev}`}` : `before=${from.before}`}`)
/** `clientId` is made once per message and sent again unchanged when a send is tried again, so it never doubles */
export const sendMessage = (id: string, text: string, clientId: string) => communityCall<{ seq: number; at: string; clientId: string }>('POST', `${talk(id)}/messages`, { text, clientId })
export const markRead = (id: string, upTo: number) => communityCall<unknown>('POST', `${talk(id)}/read`, { upTo })
export const deleteMessage = (id: string, seq: number) => communityCall<unknown>('POST', `${talk(id)}/messages/${seq}/delete`, {})
/** my own plain message, for a while after it was sent */
export const editMessage = (id: string, seq: number, text: string) => communityCall<{ seq: number; text: string; edited: string }>('POST', `${talk(id)}/messages/${seq}/edit`, { text })
export const muteConversation = (id: string, muted: boolean) => communityCall<{ muted: boolean }>('POST', `${talk(id)}/mute`, { muted })
export const fetchDeviceCodes = (id: string) => communityCall<DeviceCodes>('GET', `${talk(id)}/devices`)
/** on the computer only: these new devices of the other person are known from now on */
export const devicesSeen = (id: string, devices: string[]) => communityCall<DeviceCodes>('POST', `${talk(id)}/devices/seen`, { devices })


export const giveTask = (id: string, task: { assignee: string; title: string; details?: string; due?: string }) => communityCall<{ seq: number; at: string; clientId: string }>('POST', `${talk(id)}/tasks`, task)
export const setTaskStatus = (id: string, seq: number, status: TaskStatus) => communityCall<{ status: TaskStatus; updatedAt: string }>('POST', `${talk(id)}/messages/${seq}/status`, { status })
/** for me and from me; asking also keeps my own Tasks in step */
export const fetchTasks = () => communityCall<{ tasks: SharedTask[] }>('GET', `${AT}/tasks`)
/** `member`: the Circle whose channel this is, when the template is shared to use while a member of it */
export const shareTemplate = (id: string, templateId: string, member?: { circle: string }) => communityCall<{ seq: number; at: string; package: string }>('POST', `${talk(id)}/assets`, member ? { templateId, term: 'member', circle: member.circle } : { templateId })
/** every task of one conversation: the list of a tasks channel */
export const fetchChannelTasks = (id: string) => communityCall<{ tasks: SharedTask[] }>('GET', `${talk(id)}/tasks`)
/** the lines about removed templates were read */
export const clearSharingNotices = () => communityCall<{ ok: true }>('POST', `${AT}/sharing/seen`, {})
/** what somebody shared becomes one of my templates */
export const takeShared = (id: string, seq: number) => communityCall<{ template: OwnTemplate }>('POST', `${talk(id)}/messages/${seq}/take`, {})
export const fetchSharing = () => communityCall<Sharing>('GET', `${AT}/sharing`)
export const findListings = (q: string) => communityCall<{ listings: Listing[] }>('GET', `${AT}/listings?q=${encodeURIComponent(q)}`)
export const listingsOf = (handle: string) => communityCall<{ listings: Listing[] }>('GET', `${AT}/listings?of=${one(handle)}`)
const listing = (id: string) => `${AT}/listings/${encodeURIComponent(id)}`
export const makePublic = (templateId: string, summary?: string) => communityCall<{ listing: MyListing }>('POST', `${AT}/listings`, summary ? { templateId, summary } : { templateId })
/** `templateId`: the package is sent again from the template as it is now */
export const updateListing = (id: string, change: { summary?: string; templateId?: string }) => communityCall<{ listing: MyListing }>('POST', `${listing(id)}/update`, change)
export const takeDownListing = (id: string) => communityCall<{ ok: true }>('POST', `${listing(id)}/delete`, {})
export const installListing = (id: string) => communityCall<{ template: OwnTemplate }>('POST', `${listing(id)}/install`, {})

const before = (stamp?: number) => (stamp === undefined ? '' : `before=${stamp}`)
const post = (id: string) => `${AT}/posts/${encodeURIComponent(id)}`
export const fetchFeed = (scope: FeedScope, stamp?: number) => {
  const q = [scope === 'public' ? 'scope=public' : '', before(stamp)].filter(Boolean).join('&')
  return communityCall<PostPage>('GET', `${AT}/feed${q ? `?${q}` : ''}`)
}
export const fetchPostsOf = (handle: string, stamp?: number) => communityCall<PostPage>('GET', `${AT}/posts?of=${one(handle)}${stamp === undefined ? '' : `&${before(stamp)}`}`)
export const sendPost = (p: PostInput) => communityCall<{ post: Post }>('POST', `${AT}/posts`, p)
export const fetchPost = (id: string) => communityCall<{ post: Post; comments: PostComment[] }>('GET', post(id))
export const likePost = (id: string, like: boolean) => communityCall<{ likes: number; liked: boolean }>('POST', `${post(id)}/${like ? 'like' : 'unlike'}`, {})
export const sendComment = (id: string, body: string) => communityCall<{ comment: PostComment }>('POST', `${post(id)}/comments`, { body })
export const deletePost = (id: string) => communityCall<unknown>('POST', `${post(id)}/delete`, {})
export const deleteComment = (id: string) => communityCall<unknown>('POST', `${AT}/comments/${encodeURIComponent(id)}/delete`, {})
/** `image`: the new photo as base64, or null to remove it */
export const savePhoto = (image: string | null) => communityCall<{ photo: string | null }>('POST', `${AT}/photo`, { image })
/** `hidden`: with this report the thing is hidden for everybody */
export const sendReport = (target: ReportTarget, reason: string) => communityCall<{ ok: true; hidden?: boolean }>('POST', `${AT}/reports`, reportBody(target, reason))
/** my own post: its words, its link ('' takes it away) and who sees it */
export const editPost = (id: string, change: { body: string; link: string; visibility: Visibility }) => communityCall<{ post: Post }>('POST', `${post(id)}/edit`, change)
/** what of mine is hidden now; `suspended`: my account is, and that can be appealed */
export const fetchAppeals = () => communityCall<{ suspended: boolean; appeals: AppealItem[] }>('GET', `${AT}/appeals`)
/** once per decision, on the computer */
export const sendAppeal = (target: AppealTarget, text: string) => communityCall<{ ok: true }>('POST', `${AT}/appeals`, appealBody(target, text))

/* the topics (revision 3) */
const FORUM = `${AT}/forum`
const qs = (parts: [string, string | number | undefined | null][]): string => {
  const kept = parts.filter((p): p is [string, string | number] => p[1] !== undefined && p[1] !== null && p[1] !== '')
  return kept.length ? `?${kept.map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&')}` : ''
}
export const fetchForum = () => communityCall<{ topics: Topic[]; me: ForumMe }>('GET', FORUM)
export const fetchForumPosts = (o: { topic?: string; sort: Sort; t?: Span; page?: number }) =>
  communityCall<ForumPage>('GET', `${FORUM}/posts${qs([['topic', o.topic], ['sort', o.sort], ['t', o.sort === 'top' ? o.t : undefined], ['page', o.page && o.page > 1 ? o.page : undefined]])}`)
export const searchForum = (q: string, topic?: string, sort: 'top' | 'new' = 'top') => communityCall<{ posts: ForumPost[] }>('GET', `${FORUM}/search${qs([['q', q], ['topic', topic], ['sort', sort]])}`)
/** a link's preview as this computer made it (server/core/community/link-preview.ts); the picture still at full size */
export interface LinkPreviewMade {
  url: string; kind: 'page' | 'image' | 'video'; title: string; description: string; site: string
  video: { provider: 'youtube' | 'vimeo'; id: string } | null; image: { type: string; data: string } | null
}
/** a preview sent with a post: the picture made small (base64 JPEG) */
export interface PreviewInput { kind: 'page' | 'image' | 'video'; title: string; description: string; site: string; image?: string }
export interface ForumPostInput { topic: string; title: string; body?: string; link?: string; preview?: PreviewInput; images?: string[]; listing?: string; flair?: string }
export const fetchLinkPreview = (link: string) => communityCall<{ preview: LinkPreviewMade }>('POST', `${FORUM}/preview`, { link })
export const sendForumPost = (p: ForumPostInput) => communityCall<{ post: ForumPost }>('POST', `${FORUM}/posts`, p)
export const fetchForumPost = (id: string) => communityCall<{ post: ForumPost; comments: ForumComment[] }>('GET', `${FORUM}/posts/${encodeURIComponent(id)}`)
export const editForumPost = (id: string, change: { body?: string; link?: string | null; preview?: PreviewInput; flair?: string }) => communityCall<{ post: ForumPost }>('POST', `${FORUM}/posts/${encodeURIComponent(id)}/edit`, change)
export const deleteForumPost = (id: string) => communityCall<unknown>('POST', `${FORUM}/posts/${encodeURIComponent(id)}/delete`, {})
export const sendForumComment = (post: string, body: string, parent?: string) => communityCall<{ comment: ForumComment }>('POST', `${FORUM}/posts/${encodeURIComponent(post)}/comments`, parent ? { body, parent } : { body })
export const editForumComment = (id: string, body: string) => communityCall<{ comment: ForumComment }>('POST', `${FORUM}/comments/${encodeURIComponent(id)}/edit`, { body })
export const deleteForumComment = (id: string) => communityCall<unknown>('POST', `${FORUM}/comments/${encodeURIComponent(id)}/delete`, {})
export const voteForum = (target: string, value: Vote) => communityCall<{ target: string; score: number; myVote: Vote }>('POST', `${FORUM}/vote`, { target, value })
export type ModAction = 'remove' | 'restore' | 'lock' | 'unlock' | 'pin' | 'unpin' | 'flair'
export const moderateForum = (target: string, action: ModAction, flair?: string) => communityCall<unknown>('POST', `${FORUM}/mod`, action === 'flair' ? { target, action, flair: flair ?? '' } : { target, action })
export const fetchForumMember = (handle: string) => communityCall<{ member: ForumMember; posts: ForumPost[]; comments: MemberComment[] }>('GET', `${FORUM}/people/${one(handle)}`)

const PICTURES_KEPT = 150
const pictures = new Map<string, Promise<Picture>>()
/** a picture by its id; kept while the page is open, because a picture never changes under its id */
export function fetchPicture(id: string): Promise<Picture> {
  const have = pictures.get(id)
  if (have) return have
  // away from home the phone app fetches it (communityTransport): the same { mime, data }
  const asked = communityCall<Picture>('GET', `${AT}/pictures/${encodeURIComponent(id)}`)
  if (pictures.size >= PICTURES_KEPT) pictures.delete(pictures.keys().next().value as string)
  pictures.set(id, asked)
  asked.catch(() => { if (pictures.get(id) === asked) pictures.delete(id) })
  return asked
}

const circle = (id: string) => `${AT}/circles/${encodeURIComponent(id)}`
export const fetchCircles = () => communityCall<CircleLists>('GET', `${AT}/circles`)
/** listed Circles only */
export const findCircles = (q: string) => communityCall<{ circles: FoundCircle[] }>('GET', `${AT}/circles?q=${encodeURIComponent(q)}`)
export const makeCircle = (c: CircleInput) => communityCall<{ circle: CircleFull }>('POST', `${AT}/circles`, c)
export const fetchCircle = (id: string) => communityCall<{ circle: CircleFull | CircleBrief }>('GET', circle(id))
export const saveCircle = (id: string, c: Partial<CircleInput>) => communityCall<{ circle: CircleFull }>('POST', circle(id), c)
/** by the person: 'decline' also takes back their own request to join */
export const answerCircle = (id: string, what: 'decline' | 'request' | 'leave' | 'delete') => communityCall<{ ok: true }>('POST', `${circle(id)}/${what}`, {})
export const acceptCircle = (id: string) => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/accept`, {})
/** about one person; 'reject' also cancels an invitation, 'owner' hands the Circle over */
export type CirclePersonCall = 'invite' | 'approve' | 'reject' | 'remove' | 'ban' | 'unban' | 'owner'
export const circlePerson = (id: string, what: CirclePersonCall, handle: string) => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/${what}`, { handle })
export const circleRole = (id: string, handle: string, role: 'admin' | 'member') => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/role`, { handle, role })
export const addChannel = (id: string, name: string, post: CircleChannel['post'], type: ChannelType = 'chat') => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/channels`, { name, post, type })
/** a code typed by hand: 'requested' when the Circle asks for approval */
export const joinWithCode = (code: string) => communityCall<{ circle: { id: string; name: string }; state: 'member' | 'requested' }>('POST', `${AT}/circle-code`, { code })
/** the code comes back once, here */
export const makeCircleCode = (id: string, days: number, uses: number) => communityCall<{ circle: CircleFull; code: NewCircleCode }>('POST', `${circle(id)}/code`, { days, uses })
export const endCircleCode = (id: string, codeId: string) => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/endcode`, { id: codeId })
export const archiveCircle = (id: string, archived: boolean) => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/${archived ? 'archive' : 'unarchive'}`, {})
export const saveChannel = (id: string, channelId: string, c: { name?: string; post?: CircleChannel['post']; archived?: boolean }) => communityCall<{ circle: CircleFull }>('POST', `${circle(id)}/channels/${encodeURIComponent(channelId)}`, c)

/* ------------------------------------------------------------------ joining */

export const HANDLE_RE = /^[a-z][a-z0-9_]{2,29}$/
/** a handle as the person types it: small letters, no spaces, no @ in front */
export const tidyHandle = (v: string): string => v.trim().replace(/^@+/, '').toLowerCase().replace(/[\s-]+/g, '_').slice(0, 30)
/** a first suggestion from the person's name */
export const handleFromName = (name: string): string => tidyHandle(name.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/[^A-Za-z0-9 _]/g, '')).replace(/^[^a-z]+/, '')
/** what stops joining; '' when the form can go */
export function joinProblem(handle: string, name: string): string {
  if (name.trim().length < 2) return 'Type your name.'
  if (!HANDLE_RE.test(handle)) return 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.'
  return ''
}

/* ------------------------------------------------------------------ the profile */

export const NAME_MAX = 80
export const HEADLINE_MAX = 160
export const ABOUT_MAX = 2000
export const SKILLS_MAX = 20
export const LINKS_MAX = 5
export const NOTE_MAX = 300
export const SEARCH_MIN = 2
export const SEARCH_MAX = 60
export const SKILL_RE = /^[a-z0-9 +#.-]{1,30}$/
export const VISIBILITY_LABEL: Record<Visibility, string> = { public: 'Everybody', connections: 'My connections' }
export const EMPTY_PROFILE: CommunityProfile = { about: '', skills: [], links: [], listed: true, visibility: { about: 'public', skills: 'public', links: 'public' } }

const unique = (list: string[]): string[] => [...new Set(list)]
/** "Excel,  Book keeping, excel" -> ['excel', 'book keeping']: split at commas and line ends, small letters, no doubles */
export const parseSkills = (text: string): string[] => unique(text.split(/[,;\n]/).map((s) => s.trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean))
/** one link per line; empty lines and doubles dropped */
export const parseLinks = (text: string): string[] => unique(text.split(/\n/).map((s) => s.trim()).filter(Boolean))
/** only such a string is ever shown as a link that can be clicked */
export const isWebLink = (s: string): boolean => /^https:\/\/\S+$/.test(s)

export function skillsProblem(skills: string[]): string {
  if (skills.length > SKILLS_MAX) return `At most ${SKILLS_MAX} skills. You have ${skills.length}.`
  const bad = skills.find((s) => !SKILL_RE.test(s))
  if (bad === undefined) return ''
  return bad.length > 30 ? `A skill is at most 30 characters: "${bad.slice(0, 30)}..." is longer.` : `"${bad}" cannot be saved as a skill. Use letters a to z, digits, spaces and + # . -`
}
export function linksProblem(links: string[]): string {
  if (links.length > LINKS_MAX) return `At most ${LINKS_MAX} links. You have ${links.length}.`
  const bad = links.find((l) => !isWebLink(l))
  return bad === undefined ? '' : `A link starts with https:// and has no spaces. Check "${bad.slice(0, 60)}".`
}
/** what stops saving the profile; '' when it can go. Skills and links come as the person typed them. */
export function profileProblem(p: { name: string; headline: string; about: string; skills: string; links: string }): string {
  const name = p.name.trim()
  if (name.length < 2) return 'Type your name.'
  if (name.length > NAME_MAX) return `A name is at most ${NAME_MAX} characters.`
  if (p.headline.trim().length > HEADLINE_MAX) return `A headline is at most ${HEADLINE_MAX} characters.`
  if (p.about.trim().length > ABOUT_MAX) return `About is at most ${ABOUT_MAX} characters.`
  return skillsProblem(parseSkills(p.skills)) || linksProblem(parseLinks(p.links))
}
/** what stops a search; '' when it can go */
export const searchProblem = (q: string): string => (q.trim().length < SEARCH_MIN ? `Type at least ${SEARCH_MIN} characters.` : q.trim().length > SEARCH_MAX ? `Search with at most ${SEARCH_MAX} characters.` : '')

/* ------------------------------------------------------------------ people */

export type PersonAct = 'connect' | 'accept'
/** the one thing a card offers for a person: its wording, and what pressing it does (null: nothing to press) */
export function relationAction(relation: Relation): { label: string; act: PersonAct | null } {
  if (relation === 'none') return { label: 'Connect', act: 'connect' }
  if (relation === 'incoming') return { label: 'Accept', act: 'accept' }
  if (relation === 'outgoing') return { label: 'Request sent', act: null }
  if (relation === 'connected') return { label: 'Connected', act: null }
  return { label: 'You', act: null }
}

export type Parting = 'remove' | 'takeBack' | 'block'
/** what the page asks before ending something with a person, and what it honestly says will happen */
export function partingWords(what: Parting, who: { handle: string; name: string }): { title: string; sentence: string; confirm: string } {
  if (what === 'remove') return { title: `Remove ${who.name} from your connections?`, sentence: 'The connection ends for both of you, and what each of you shows only to connections is hidden from the other again.', confirm: 'Remove' }
  if (what === 'takeBack') return { title: 'Take back your request?', sentence: `Your request to connect with @${who.handle} is withdrawn.`, confirm: 'Take back' }
  return { title: `Block ${who.name}?`, sentence: `A connection with @${who.handle} ends, and from then on neither of you finds or sees the other. @${who.handle} is not told.`, confirm: 'Block' }
}

/** a day as the person reads it; '' for no or a broken date */
export function dayText(iso: string | undefined | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

/* ------------------------------------------------------------------ notices */

/** a 'connection' notice names what happened and who: 'request:asha_rao' -> ['request', 'asha_rao']; null when it is neither */
export function connectionEvent(e: CommunityEvent): { what: 'request' | 'accepted'; handle: string } | null {
  if (e.kind !== 'connection') return null
  const cut = e.ref.indexOf(':')
  const what = e.ref.slice(0, cut)
  const handle = e.ref.slice(cut + 1)
  if (cut < 1 || (what !== 'request' && what !== 'accepted') || !HANDLE_RE.test(handle)) return null
  return { what, handle }
}
/** what a notice says */
export function eventText(e: CommunityEvent, handle: string): string {
  if (e.kind === 'notice' && e.ref === 'welcome') return `Welcome to the community, @${handle}. Your account is ready.`
  if (e.kind === 'notice') return moderationText(e.ref) ?? 'A notice from PA Studio.'
  if (e.kind === 'post') return postNoticeText(e.ref)
  if (e.kind === 'forum') return forumNoticeText(e)
  if (e.kind === 'message') return 'You have a new message.'
  if (e.kind === 'invite') return 'Something new in a Circle: an invitation or a request.'
  const joined = memberEvent(e)
  if (joined) return joined.what === 'joined' ? `@${joined.handle} joined a Circle you are in.` : `@${joined.handle} left a Circle you are in.`
  if (e.kind === 'task') return 'Something new about a task: one for you, or an answer to one of yours.'
  if (e.kind === 'asset') return 'Somebody shared a template with you.'
  const c = connectionEvent(e)
  if (c?.what === 'request') return `@${c.handle} wants to connect.`
  if (c?.what === 'accepted') return `@${c.handle} accepted your request. You are connected.`
  return 'Something new arrived. This copy of PA Studio cannot show it yet: update PA Studio.'
}
/** a request to connect can be answered on the Connections tab, so its notice gets an "Open" */
export const eventOpensConnections = (e: CommunityEvent): boolean => connectionEvent(e)?.what === 'request'
/** a 'message' notice (or an 'asset' one: a template was shared) names its conversation, which "Open" shows on the Messages tab; null when it names none */
export const messageEvent = (e: CommunityEvent): string | null => ((e.kind === 'message' || e.kind === 'asset') && /^[A-Za-z0-9_-]{1,64}$/.test(e.ref) ? e.ref : null)
/** an 'invite' notice names its Circle (an invitation, a request to join, or being let in), which "Open" shows on the Circles tab; null when it names none */
export const circleEvent = (e: CommunityEvent): string | null => (e.kind === 'invite' && /^[A-Za-z0-9_-]{1,64}$/.test(e.ref) ? e.ref : memberEvent(e)?.circle ?? null)
/** a 'member' notice names what happened, the Circle and who: 'joined:cir_...:asha_rao'; null when it is none */
export function memberEvent(e: CommunityEvent): { what: 'joined' | 'left'; circle: string; handle: string } | null {
  if (e.kind !== 'member') return null
  const [what, circle, handle] = e.ref.split(':')
  if ((what !== 'joined' && what !== 'left') || !/^[A-Za-z0-9_-]{1,64}$/.test(circle ?? '') || !HANDLE_RE.test(handle ?? '')) return null
  return { what, circle: circle!, handle: handle! }
}
/** a 'task' notice gets an "Open" that shows the Tasks tab */
export const taskEvent = (e: CommunityEvent): boolean => e.kind === 'task'
const newestOf = (events: CommunityEvent[], kind: string): number => events.reduce((m, e) => (e.kind === kind && e.seq > m ? e.seq : m), 0)
/** the newest notice about connections (0: none); when it moves, the lists of people are read again */
export const newestConnectionEvent = (events: CommunityEvent[]): number => newestOf(events, 'connection')
/** the newest notice about a message (0: none); when it moves, the list of conversations is read again */
export const newestMessageEvent = (events: CommunityEvent[]): number => Math.max(newestOf(events, 'message'), newestOf(events, 'asset'))
/** the newest notice about a task (0: none); when it moves, the Tasks tab reads again */
export const newestTaskEvent = (events: CommunityEvent[]): number => newestOf(events, 'task')
/** the newest notice about a Circle or a message (0: none); when it moves, the list of Circles is read again */
export const newestCircleEvent = (events: CommunityEvent[]): number => Math.max(newestOf(events, 'invite'), newestOf(events, 'message'), newestOf(events, 'member'))
