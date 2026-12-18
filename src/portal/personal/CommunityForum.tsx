/**
 * Community (PA Studio), revision 3: the topics (docs/plan/personal-community-spec.md section 17). Every activated
 * copy is a member; the Home tab shows the topics, their posts sorted Hot, New or Top, one post with its comments in
 * threads, a member's page with karma, search, and the staff's actions. Writing asks for a name first ("How you
 * appear"); reading and voting do not. The rules are in forumRules, the calls in communityApi; the gateway decides
 * (gateway/site/app/forum.php). Quiet like the rest of PA Studio: hairlines, one indigo, no second accent.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowBigDown, ArrowBigUp, ArrowLeft, AtSign, ChevronDown, ChevronRight, Ellipsis, Hash, ImagePlus, LayoutTemplate, Link2, Lock, MessageSquare, Pencil, Pin, Plus, Search, ShieldCheck, Trash2, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { PlatformError } from '@/platform'
import { ConfirmDialog, Empty, Field, Panel, Segmented, errMsg, useToast } from '../kit'
import { Avatar, PictureButton, PostPictures, shrinkFetched } from './CommunityPicture'
import { LinkCard, MadePreview, PreviewNote, PreviewThumb, hostOf, useLinkPreview } from './CommunityLinkPreview'
import { reportLink, useReport } from './CommunityReport'
import {
  chooseName, deleteForumComment, deleteForumPost, editForumComment, editForumPost, fetchForum, fetchForumMember, fetchForumPost, fetchForumPosts, fetchSharing,
  fetchLinkPreview, moderateForum, searchForum, sendForumComment, sendForumPost, tidyHandle, HANDLE_RE, voteForum,
  type CommunityView, type LinkPreviewMade, type ModAction, type MyListing, type PreviewInput,
} from './communityApi'
import {
  AUTO_HANDLE_RE, COMMENT_SORTS, DEPTH_MAX, FORUM_COMMENT_MAX, LEAVES_THE_COMPUTER, SORTS, SPANS, STAYS_HERE, TITLE_MAX, BODY_MAX,
  canAnswer, commentTree, countUnder, excerpt, flairOf, flairsFor, forumBodyProblem, forumCommentProblem, isPlaceholder, karmaText, nextVote, ownStateLine,
  placeholderText, postKind, postableTopics, scoreAfter, scoreText, titleProblem, topicOf, withComment, writerMayChangeFlair,
  type CommentNode, type CommentSort, type ForumBy, type ForumComment, type ForumMe, type ForumMember, type ForumPost, type MemberComment, type Sort, type Span, type Topic, type Vote,
} from './forumRules'
import { POST_LINK_MAX, POST_PICTURE_SIDE, POST_PICTURES_MAX, PREVIEW_PICTURE_SIDE, agoText, isHttpsLink } from './postRules'
import { offered } from './phoneRules'
import { useOnPhone } from './useOnPhone'

const select = 'h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/30'
const LATER_KEY = 'pa.community.nameLater'

type Screen = { kind: 'list' } | { kind: 'post'; id: string } | { kind: 'member'; handle: string } | { kind: 'search'; q: string }

/** what the Home tab shares with what it draws */
interface Forum {
  topics: Topic[]
  me: ForumMe
  staff: boolean
  /** runs `then` once the person has a name; asks for one first */
  named(then: () => void): void
  /** an answer of the gateway that says a name is needed: the dialog opens; true when it was that */
  nameNeeded(e: unknown): boolean
  openPost(id: string): void
  openMember(handle: string): void
}

/* ------------------------------------------------------------------ the tab */

export function HomeTab({ view, onView, focus, onOpenPerson }: { view: CommunityView; onView(v: CommunityView): void; focus: string | null; onOpenPerson(handle: string): void }) {
  const onPhone = useOnPhone()
  const [data, setData] = useState<{ topics: Topic[]; me: ForumMe } | null>(null)
  const [error, setError] = useState('')
  const [screen, setScreen] = useState<Screen>({ kind: 'list' })
  const [topic, setTopic] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  // the name is asked for before writing; `then` is what was being done
  const [asking, setAsking] = useState<{ then: (() => void) | null } | null>(null)
  const [later, setLater] = useState(() => typeof localStorage !== 'undefined' && localStorage.getItem(LATER_KEY) === '1')
  const [listKey, setListKey] = useState(0)

  const load = useCallback(() => fetchForum().then((r) => { setData(r); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (focus) setScreen({ kind: 'post', id: focus }) }, [focus])

  const named = data ? data.me.named : view.named !== false
  const forum: Forum | null = useMemo(() => data && {
    topics: data.topics,
    me: data.me,
    staff: data.me.role !== null,
    named: (then) => { if (named) then(); else setAsking({ then }) },
    nameNeeded: (e) => {
      if (e instanceof PlatformError && e.code === 'name_needed') { setAsking({ then: null }); return true }
      return false
    },
    openPost: (id) => setScreen({ kind: 'post', id }),
    openMember: (handle) => setScreen({ kind: 'member', handle }),
  }, [data, named])

  const afterNaming = (v: CommunityView) => {
    onView(v)
    void load()
    const then = asking?.then
    setAsking(null)
    then?.()
  }

  if (!forum) {
    return error
      ? <Empty icon={Hash} title="The topics cannot be read now" description={error} action={<Button size="sm" variant="outline" onClick={() => void load()}>Try again</Button>} />
      : <div className="py-10"><Spinner /></div>
  }

  const account = view.account
  const showCard = !named && !later && !onPhone && screen.kind === 'list' && !!account
  return (
    <div data-testid="forum-home">
      {showCard && account && (
        <Panel className="mb-5 p-5" data-testid="forum-name-card">
          <h2 className="text-sm font-semibold">How you appear in the community</h2>
          <p className="mt-1 text-sm text-muted-foreground">Every copy of PA Studio is part of the community. You can read and vote now; choose a name before you post or comment.</p>
          <NameForm handle={account.handle} name={account.name} onDone={afterNaming} onLater={() => { localStorage.setItem(LATER_KEY, '1'); setLater(true) }} />
        </Panel>
      )}

      {screen.kind === 'post' && <PostScreen key={screen.id} id={screen.id} forum={forum} onBack={() => { setScreen({ kind: 'list' }); setListKey((k) => k + 1) }} />}
      {screen.kind === 'member' && <MemberScreen key={screen.handle} handle={screen.handle} forum={forum} onBack={() => setScreen({ kind: 'list' })} onOpenPerson={onOpenPerson} />}
      {(screen.kind === 'list' || screen.kind === 'search') && (
        <ListScreen
          key={listKey} forum={forum} topic={topic} onTopic={(t) => { setTopic(t); setScreen({ kind: 'list' }) }}
          search={screen.kind === 'search' ? screen.q : null} onSearch={(q) => setScreen(q ? { kind: 'search', q } : { kind: 'list' })}
          onNew={() => forum.named(() => setComposing(true))}
        />
      )}

      <ComposeDialog open={composing} forum={forum} topic={topic} onClose={() => setComposing(false)} onPosted={(p) => { setComposing(false); setScreen({ kind: 'post', id: p.id }) }} />
      <Dialog open={asking !== null} onOpenChange={(o) => { if (!o) setAsking(null) }}>
        <DialogContent data-testid="forum-name-dialog">
          <DialogHeader>
            <DialogTitle>Choose how you appear</DialogTitle>
            <DialogDescription>Posts and comments carry a name. Choose yours first.</DialogDescription>
          </DialogHeader>
          {onPhone || !account
            ? <p className="text-sm text-muted-foreground">Choose your name on the computer: Community, then Profile.</p>
            : <NameForm handle={account.handle} name={account.name} onDone={afterNaming} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/* ------------------------------------------------------------------ how one appears */

export function NameForm({ handle, name: shown, onDone, onLater }: { handle: string; name: string; onDone(v: CommunityView): void; onLater?: () => void }) {
  const auto = AUTO_HANDLE_RE.test(handle)
  const [name, setName] = useState(auto ? '' : shown)
  const [h, setH] = useState(auto ? '' : handle)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (name.trim().length < 2) { setError('Type your name.'); return }
    if (auto && !HANDLE_RE.test(h)) { setError('A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.'); return }
    setBusy(true)
    setError('')
    try {
      onDone(await chooseName(name.trim(), auto ? h : undefined))
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={(e) => void send(e)} className="mt-4 grid gap-4" autoComplete="off" data-testid="forum-name-form">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Display name" htmlFor="fo-name"><Input id="fo-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="forum-name" /></Field>
        <Field label="Handle" htmlFor="fo-handle" hint={auto ? 'Chosen once: it cannot be changed later.' : 'Your handle stays as it is.'}>
          <div className="relative">
            <AtSign className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="fo-handle" value={h} disabled={!auto} spellCheck={false} className="pl-8" onChange={(e) => setH(tidyHandle(e.target.value))} data-testid="forum-handle" />
          </div>
        </Field>
      </div>
      <div className="rounded-lg bg-muted/50 px-4 py-3 text-xs text-muted-foreground" data-testid="forum-leaves">
        <p className="font-medium text-foreground">What leaves this computer</p>
        <ul className="mt-1 list-disc pl-4">{LEAVES_THE_COMPUTER.map((l) => <li key={l}>{l}</li>)}</ul>
        <p className="mt-1.5">{STAYS_HERE}</p>
      </div>
      {error && <p className="text-sm text-destructive" role="alert" data-testid="forum-name-error">{error}</p>}
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={busy} data-testid="forum-name-save">{busy && <Spinner />} Save</Button>
        {onLater && <button type="button" className={reportLink} onClick={onLater} data-testid="forum-name-later">Later</button>}
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ the list */

function ListScreen({ forum, topic, onTopic, search, onSearch, onNew }: {
  forum: Forum; topic: string | null; onTopic(t: string | null): void; search: string | null; onSearch(q: string): void; onNew(): void
}) {
  const [sort, setSort] = useState<Sort>('hot')
  const [span, setSpan] = useState<Span>('week')
  const [posts, setPosts] = useState<ForumPost[] | null>(null)
  const [more, setMore] = useState(false)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [q, setQ] = useState(search ?? '')
  const shownTopic = topic ? topicOf(forum.topics, topic) : undefined
  const asked = useRef(0)

  useEffect(() => {
    const n = ++asked.current
    setPosts(null)
    setError('')
    const call = search !== null
      ? searchForum(search, topic ?? undefined).then((r) => ({ posts: r.posts, more: false }))
      : fetchForumPosts({ topic: topic ?? undefined, sort, t: span })
    call.then((r) => { if (n === asked.current) { setPosts(r.posts); setMore(r.more); setPage(1) } }, (e) => { if (n === asked.current) setError(errMsg(e)) })
  }, [topic, sort, span, search])

  const next = async () => {
    setBusy(true)
    try {
      const r = await fetchForumPosts({ topic: topic ?? undefined, sort, t: span, page: page + 1 })
      setPosts((l) => [...(l ?? []), ...r.posts.filter((p) => !(l ?? []).some((o) => o.id === p.id))])
      setMore(r.more)
      setPage(page + 1)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const change = (p: ForumPost) => setPosts((l) => l && l.map((o) => (o.id === p.id ? p : o)))

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <form className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); onSearch(q.trim().length >= 2 ? q.trim() : '') }} role="search">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="fo-search" className="sr-only">Search the posts</label>
          <Input id="fo-search" value={q} maxLength={80} placeholder={shownTopic ? `Search in ${shownTopic.name}` : 'Search the community'} className="h-9 rounded-full bg-muted/40 pl-8 shadow-none" onChange={(e) => setQ(e.target.value)} data-testid="forum-search" />
        </form>
        <Button size="sm" className="rounded-full" onClick={onNew} data-testid="forum-new"><Plus /> New post</Button>
      </div>

      <nav aria-label="Topics" className="-mx-1 mt-4 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" data-testid="forum-topics">
        <TopicChip active={topic === null} onClick={() => onTopic(null)} testId="forum-topic-all">All topics</TopicChip>
        {forum.topics.filter((t) => !t.archived).map((t) => <TopicChip key={t.id} active={topic === t.id} onClick={() => onTopic(t.id)} testId={`forum-topic-${t.id}`}>{t.name}</TopicChip>)}
      </nav>

      {shownTopic && (
        <div className="mt-4" data-testid="forum-topic-head">
          <h2 className="text-base font-semibold">{shownTopic.name}</h2>
          {shownTopic.about && <p className="mt-0.5 text-sm text-muted-foreground">{shownTopic.about}</p>}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {search !== null ? (
          <p className="flex flex-1 items-center gap-2 text-sm text-muted-foreground" data-testid="forum-search-line">
            Posts with &ldquo;{search}&rdquo;
            <button type="button" className={reportLink} onClick={() => { setQ(''); onSearch('') }} data-testid="forum-search-clear">Clear</button>
          </p>
        ) : (
          <>
            <Segmented label="Sort the posts" size="sm" value={sort} onChange={setSort} options={SORTS} />
            {sort === 'top' && (
              <select aria-label="Of which time" className={select} value={span} onChange={(e) => setSpan(e.target.value as Span)} data-testid="forum-span">
                {SPANS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            )}
          </>
        )}
      </div>

      {error && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="forum-error">{error}</p>}
      {posts === null && !error && <div className="py-10"><Spinner /></div>}
      {posts && posts.length === 0 && (
        <Empty className="mt-4" icon={Hash} title={search !== null ? 'Nothing found' : 'No posts here yet'} description={search !== null ? 'Try other words, or search all topics.' : 'Start the conversation: ask a question or share what worked for you.'} />
      )}
      {posts && posts.length > 0 && (
        <Panel className="mt-3 divide-y divide-border overflow-hidden" data-testid="forum-posts">
          {posts.map((p) => <PostRow key={p.id} post={p} forum={forum} showTopic={!topic} onChange={change} />)}
        </Panel>
      )}
      {more && <div className="mt-3 flex justify-center"><Button size="sm" variant="ghost" disabled={busy} onClick={() => void next()} data-testid="forum-more">{busy && <Spinner />} Show more</Button></div>}
    </div>
  )
}

function TopicChip({ active, onClick, children, testId }: { active: boolean; onClick(): void; children: ReactNode; testId: string }) {
  return (
    <button
      type="button" onClick={onClick} aria-pressed={active} data-testid={testId}
      className={cn('h-8 shrink-0 rounded-full px-3 text-sm transition-colors', active ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
    >
      {children}
    </button>
  )
}

/** one post in a list: the votes, then what it is about */
function PostRow({ post: p, forum, showTopic, onChange }: { post: ForumPost; forum: Forum; showTopic: boolean; onChange(p: ForumPost): void }) {
  const now = Date.now()
  const kind = postKind(p)
  const flair = flairOf(forum.topics, p.topic, p.flair)
  const open = () => forum.openPost(p.id)
  return (
    <div
      role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }}
      className="flex cursor-pointer gap-3 px-3 py-3 outline-none transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 sm:px-4" data-testid={`forum-post-${p.id}`}
    >
      <Votes target={p.id} score={p.score} myVote={p.myVote} vertical disabled={!!p.deleted || !!p.removed} onChange={(score, myVote) => onChange({ ...p, score, myVote })} />
      <div className="min-w-0 flex-1">
        <Meta topic={showTopic ? topicOf(forum.topics, p.topic)?.name : undefined} by={p.by} at={p.at} now={now} pinned={p.pinned} locked={p.locked} />
        <h3 className="mt-0.5 text-[15px] font-medium leading-snug text-foreground">
          {flair && <FlairMark label={flair.label} />}
          {p.title}
        </h3>
        {p.deleted && <p className="mt-0.5 text-sm text-muted-foreground">[deleted]</p>}
        {!p.deleted && kind === 'text' && p.body && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{excerpt(p.body)}</p>}
        {kind === 'link' && p.link && <p className="mt-1 flex items-center gap-1 truncate text-xs text-muted-foreground"><Link2 className="size-3.5 shrink-0" aria-hidden />{p.preview?.site || hostOf(p.link)}</p>}
        {kind === 'pictures' && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><ImagePlus className="size-3.5" aria-hidden />{p.images.length === 1 ? '1 picture' : `${p.images.length} pictures`}</p>}
        {kind === 'template' && p.listing && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><LayoutTemplate className="size-3.5" aria-hidden />{p.listing.name}</p>}
        <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground"><MessageSquare className="size-3.5" aria-hidden />{p.comments === 1 ? '1 comment' : `${p.comments} comments`}</p>
        {ownStateLine(p) && <p className="mt-1 text-xs text-muted-foreground">{ownStateLine(p)}</p>}
      </div>
      {!p.deleted && <PreviewThumb image={p.images[0] ?? p.preview?.image} video={!p.images.length && p.preview?.kind === 'video'} />}
    </div>
  )
}

function FlairMark({ label }: { label: string }) {
  return <span className="mr-1.5 inline-flex translate-y-[-1px] items-center rounded-full bg-accent px-2 py-px align-middle text-[11px] font-medium text-accent-foreground">{label}</span>
}

function Meta({ topic, by, at, now, pinned, locked, edited }: { topic?: string; by: ForumBy | null; at: string; now: number; pinned?: boolean; locked?: boolean; edited?: string | null }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      {pinned && <span className="flex items-center gap-0.5 font-medium text-primary"><Pin className="size-3" aria-hidden />Pinned</span>}
      {topic && <span className="font-medium text-foreground/80">{topic}</span>}
      {topic && <span aria-hidden>·</span>}
      <ByLine by={by} />
      <span aria-hidden>·</span>
      <time dateTime={at}>{agoText(at, now)}</time>
      {edited && <span>(edited)</span>}
      {locked && <span className="flex items-center gap-0.5"><Lock className="size-3" aria-hidden />Locked</span>}
    </p>
  )
}

function ByLine({ by }: { by: ForumBy | null }) {
  if (!by) return <span>[deleted]</span>
  return (
    <span className="inline-flex items-center gap-1">
      <span>{by.name}</span>
      {by.staff && <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1 text-[10px] font-medium text-primary" title="Pothipath staff"><ShieldCheck className="size-3" aria-hidden />Pothipath</span>}
    </span>
  )
}

/* ------------------------------------------------------------------ votes */

function Votes({ target, score, myVote, onChange, vertical, disabled, size = 'md' }: {
  target: string; score: number; myVote: Vote; onChange(score: number, myVote: Vote): void; vertical?: boolean; disabled?: boolean; size?: 'sm' | 'md'
}) {
  const { fail } = useToast()
  const [busy, setBusy] = useState(false)
  const press = async (e: React.MouseEvent, arrow: 1 | -1) => {
    e.stopPropagation()
    if (busy || disabled) return
    const to = nextVote(myVote, arrow)
    const was = { score, myVote }
    onChange(scoreAfter(score, myVote, to), to)
    setBusy(true)
    try {
      const r = await voteForum(target, to)
      onChange(r.score, r.myVote)
    } catch (err) {
      onChange(was.score, was.myVote)
      fail(err)
    } finally {
      setBusy(false)
    }
  }
  const icon = size === 'sm' ? 'size-4' : 'size-5'
  const arrow = (dir: 1 | -1) => {
    const Icon = dir === 1 ? ArrowBigUp : ArrowBigDown
    const on = myVote === dir
    return (
      <button
        type="button" disabled={disabled} aria-pressed={on} aria-label={dir === 1 ? 'Upvote' : 'Downvote'} onClick={(e) => void press(e, dir)} data-testid={`vote-${dir === 1 ? 'up' : 'down'}-${target}`}
        className={cn('grid place-items-center rounded-md p-0.5 transition-colors hover:bg-muted disabled:opacity-40', on ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
      >
        <Icon className={cn(icon, on && 'fill-current')} aria-hidden />
      </button>
    )
  }
  return (
    <div className={cn('flex shrink-0 items-center', vertical ? 'w-8 flex-col gap-0' : 'gap-0.5')} onClick={(e) => e.stopPropagation()}>
      {arrow(1)}
      <span className={cn('min-w-6 text-center text-xs font-medium tabular-nums', myVote !== 0 ? 'text-primary' : 'text-foreground')} data-testid={`score-${target}`}>{scoreText(score)}</span>
      {arrow(-1)}
    </div>
  )
}

/* ------------------------------------------------------------------ one post */

function PostScreen({ id, forum, onBack }: { id: string; forum: Forum; onBack(): void }) {
  const { toast, fail } = useToast()
  const [post, setPost] = useState<ForumPost | null>(null)
  const [comments, setComments] = useState<ForumComment[]>([])
  const [error, setError] = useState('')
  const [sort, setSort] = useState<CommentSort>('best')
  const [deleting, setDeleting] = useState(false)
  const [editing, setEditing] = useState(false)
  const reporting = useReport()
  const reload = useCallback(() => fetchForumPost(id).then((r) => { setPost(r.post); setComments(r.comments); setError('') }, (e) => setError(errMsg(e))), [id])
  useEffect(() => { void reload() }, [reload])
  const tree = useMemo(() => commentTree(comments, sort), [comments, sort])

  const back = <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="forum-back"><ArrowLeft className="size-4" />Topics</button>
  if (!post) return <div>{back}{error ? <p className="text-sm text-destructive" role="alert" data-testid="forum-error">{error}</p> : <Spinner />}</div>

  const now = Date.now()
  const flair = flairOf(forum.topics, post.topic, post.flair)
  const gone = !!post.deleted || (!!post.removed && !post.mine && !forum.staff)
  const mod = async (action: ModAction, f?: string) => {
    try {
      await moderateForum(post.id, action, f)
      toast('Done.', 'success')
      void reload()
    } catch (e) {
      fail(e)
    }
  }
  const added = (c: ForumComment) => { setComments((l) => [...l, c]); setPost((p) => p && { ...p, comments: p.comments + 1 }) }

  return (
    <div data-testid="forum-post-view">
      {back}
      <article className="flex gap-3">
        <Votes target={post.id} score={post.score} myVote={post.myVote} vertical disabled={gone} onChange={(score, myVote) => setPost({ ...post, score, myVote })} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/80">{topicOf(forum.topics, post.topic)?.name ?? post.topic}</span>
            <span aria-hidden>·</span>
            {post.by ? <button type="button" className="hover:text-foreground hover:underline" onClick={() => post.by && forum.openMember(post.by.handle)} data-testid="forum-post-by"><ByLine by={post.by} /></button> : <ByLine by={null} />}
            <span aria-hidden>·</span>
            <time dateTime={post.at}>{agoText(post.at, now)}</time>
            {post.edited && <span>(edited)</span>}
          </p>
          <h1 className="mt-1 text-lg font-semibold leading-snug">{flair && <FlairMark label={flair.label} />}{post.title}</h1>
          {(post.pinned || post.locked) && (
            <p className="mt-1 flex gap-3 text-xs text-muted-foreground">
              {post.pinned && <span className="flex items-center gap-1 text-primary"><Pin className="size-3.5" />Pinned in this topic</span>}
              {post.locked && <span className="flex items-center gap-1" data-testid="forum-locked"><Lock className="size-3.5" />Locked: no new comments</span>}
            </p>
          )}
          {ownStateLine(post) && <p className="mt-2 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground" data-testid="forum-own-state">{ownStateLine(post)}</p>}
          {post.deleted && <p className="mt-2 text-sm text-muted-foreground">[deleted]</p>}
          {!post.deleted && post.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed" data-testid="forum-post-body">{post.body}</p>}
          {!post.deleted && post.link && <LinkCard link={post.link} preview={post.preview} postId={post.id} />}
          {!post.deleted && <PostPictures ids={post.images} by={post.by?.name ?? 'a member'} postId={post.id} />}
          {!post.deleted && post.listing && (
            <div className="mt-3 flex items-center gap-3 rounded-lg border border-border px-3 py-2.5" data-testid="forum-post-listing">
              <LayoutTemplate className="size-4 text-primary" aria-hidden />
              <div className="min-w-0 flex-1 text-sm"><p className="truncate font-medium">{post.listing.name}</p><p className="text-xs text-muted-foreground">A public template ({post.listing.kind}). Find it under Public templates.</p></div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><MessageSquare className="size-3.5" />{post.comments === 1 ? '1 comment' : `${post.comments} comments`}</span>
            {post.mine && !post.deleted && <button type="button" className={reportLink} onClick={() => setEditing(true)} data-testid="forum-post-edit">Edit</button>}
            {post.mine && !post.deleted && <button type="button" className={reportLink} onClick={() => setDeleting(true)} data-testid="forum-post-delete">Delete</button>}
            {!post.mine && !gone && post.by && <button type="button" className={reportLink} onClick={() => reporting.report({ kind: 'thread', ref: post.id, name: post.by?.name })} data-testid="forum-post-report">Report</button>}
            {forum.staff && <StaffMenu post={post} forum={forum} onAction={(a, f) => void mod(a, f)} />}
          </div>
        </div>
      </article>

      <div className="mt-6 border-t border-border pt-4">
        {post.locked || post.deleted
          ? <p className="text-sm text-muted-foreground">{post.deleted ? 'This post was deleted.' : 'This post is locked. Nobody can comment.'}</p>
          : <CommentBox forum={forum} postId={post.id} onAdded={added} placeholder="Add a comment" testId="forum-comment" />}
        {comments.length > 0 && (
          <div className="mt-5 flex items-center gap-2">
            <h2 className="flex-1 text-sm font-semibold">Comments</h2>
            <Segmented label="Sort the comments" size="sm" value={sort} onChange={setSort} options={COMMENT_SORTS} />
          </div>
        )}
        <div className="mt-2 grid gap-1" data-testid="forum-comments">
          {tree.map((n) => <CommentBranch key={n.comment.id} node={n} post={post} forum={forum} onChange={setComments} onAdded={added} report={reporting.report} />)}
        </div>
      </div>

      <ConfirmDialog
        open={deleting} onOpenChange={setDeleting} title="Delete this post?" confirmLabel="Delete post"
        description={<p>{post.comments > 0 ? 'The comments stay; the post shows as [deleted] above them.' : 'The post is deleted for everybody.'}</p>}
        onConfirm={async () => { await deleteForumPost(post.id); toast('Post deleted.', 'success'); onBack() }}
      />
      <EditPostDialog open={editing} post={post} forum={forum} onClose={() => setEditing(false)} onSaved={(p) => { setPost(p); setEditing(false) }} />
      {reporting.dialog}
    </div>
  )
}

function StaffMenu({ post, forum, onAction }: { post: ForumPost; forum: Forum; onAction(a: ModAction, flair?: string): void }) {
  const flairs = flairsFor(topicOf(forum.topics, post.topic), true)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex items-center gap-1 rounded px-1 text-primary hover:bg-muted" data-testid="forum-staff-menu"><ShieldCheck className="size-3.5" />Moderate<ChevronDown className="size-3" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => onAction(post.pinned ? 'unpin' : 'pin')} data-testid="forum-staff-pin">{post.pinned ? 'Unpin' : 'Pin in this topic'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction(post.locked ? 'unlock' : 'lock')} data-testid="forum-staff-lock">{post.locked ? 'Unlock' : 'Lock comments'}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onAction(post.removed ? 'restore' : 'remove')} data-testid="forum-staff-remove">{post.removed ? 'Restore' : 'Remove'}</DropdownMenuItem>
        {flairs.length > 0 && <DropdownMenuSeparator />}
        {flairs.length > 0 && <DropdownMenuLabel className="text-xs text-muted-foreground">Flair</DropdownMenuLabel>}
        {flairs.map((f) => <DropdownMenuItem key={f.id} onSelect={() => onAction('flair', f.id)}>{f.label}{post.flair === f.id ? ' ✓' : ''}</DropdownMenuItem>)}
        {post.flair && <DropdownMenuItem onSelect={() => onAction('flair', '')}>No flair</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------ comments */

function CommentBox({ forum, postId, parent, onAdded, onCancel, placeholder, testId, autoFocus }: {
  forum: Forum; postId: string; parent?: string; onAdded(c: ForumComment): void; onCancel?: () => void; placeholder: string; testId: string; autoFocus?: boolean
}) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = (e: FormEvent) => {
    e.preventDefault()
    const p = forumCommentProblem(body)
    if (p) { setError(p); return }
    forum.named(() => {
      setBusy(true)
      setError('')
      sendForumComment(postId, body.trim(), parent).then(
        (r) => { setBody(''); onAdded(r.comment); onCancel?.() },
        (err) => { if (!forum.nameNeeded(err)) setError(errMsg(err)) },
      ).finally(() => setBusy(false))
    })
  }
  return (
    <form onSubmit={send} className="grid gap-2" data-testid={testId}>
      <Panel className="overflow-hidden transition-colors focus-within:border-ring/60">
        <label htmlFor={`${testId}-body`} className="sr-only">{placeholder}</label>
        <Textarea
          id={`${testId}-body`} rows={2} maxLength={FORUM_COMMENT_MAX} value={body} placeholder={placeholder} autoFocus={autoFocus}
          className="min-h-14 resize-none rounded-none border-0 bg-transparent px-3 pt-2.5 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(e) => setBody(e.target.value)} data-testid={`${testId}-input`}
        />
        <div className="flex items-center justify-end gap-2 px-2 pb-2">
          {onCancel && <Button type="button" size="xs" variant="ghost" onClick={onCancel}>Cancel</Button>}
          <Button type="submit" size="xs" disabled={busy || !body.trim()} data-testid={`${testId}-send`}>{busy && <Spinner />} {parent ? 'Reply' : 'Comment'}</Button>
        </div>
      </Panel>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </form>
  )
}

function CommentBranch({ node, post, forum, onChange, onAdded, report }: {
  node: CommentNode; post: ForumPost; forum: Forum; onChange(f: (l: ForumComment[]) => ForumComment[]): void; onAdded(c: ForumComment): void
  report(t: { kind: 'reply'; ref: string; name?: string }): void
}) {
  const { toast, fail } = useToast()
  const c = node.comment
  const [folded, setFolded] = useState(false)
  const [replying, setReplying] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const now = Date.now()
  const hidden = isPlaceholder(c)
  const canReply = !post.locked && !post.deleted && canAnswer(c.depth) && !hidden
  const saveEdit = async () => {
    if (editing === null) return
    const p = forumCommentProblem(editing)
    if (p) { toast(p, 'error'); return }
    try {
      const r = await editForumComment(c.id, editing.trim())
      onChange((l) => withComment(l, c.id, r.comment))
      setEditing(null)
    } catch (e) {
      fail(e)
    }
  }
  const mod = async (action: ModAction) => {
    try {
      await moderateForum(c.id, action)
      onChange((l) => withComment(l, c.id, action === 'remove' ? { removed: true } : { removed: undefined }))
    } catch (e) {
      fail(e)
    }
  }
  return (
    <div className="relative" data-testid={`forum-comment-${c.id}`}>
      <div className="flex items-center gap-1.5 pt-2 text-xs text-muted-foreground">
        <button type="button" aria-label={folded ? 'Show this thread' : 'Fold this thread'} aria-expanded={!folded} className="grid size-5 place-items-center rounded hover:bg-muted hover:text-foreground" onClick={() => setFolded(!folded)} data-testid={`forum-fold-${c.id}`}>
          {folded ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
        {c.by && !hidden ? <Avatar photo={c.by.photo} name={c.by.name} className="size-5 text-[9px]" /> : null}
        {c.by && !hidden ? <button type="button" className="font-medium text-foreground/90 hover:underline" onClick={() => c.by && forum.openMember(c.by.handle)}><ByLine by={c.by} /></button> : <span>{hidden ? '' : '[deleted]'}</span>}
        <span aria-hidden>·</span>
        <time dateTime={c.at}>{agoText(c.at, now)}</time>
        {c.edited && <span>(edited)</span>}
        {folded && node.children.length > 0 && <span>· {countUnder(node)} more</span>}
      </div>
      {!folded && (
        <div className="ml-2.5 border-l border-border pl-4 hover:border-foreground/20">
          {hidden ? <p className="py-1 text-sm italic text-muted-foreground">{placeholderText(c)}</p> : editing !== null ? (
            <div className="grid gap-2 py-1">
              <Textarea rows={3} maxLength={FORUM_COMMENT_MAX} value={editing} onChange={(e) => setEditing(e.target.value)} data-testid={`forum-comment-edit-input-${c.id}`} />
              <div className="flex gap-2"><Button size="xs" onClick={() => void saveEdit()} data-testid={`forum-comment-edit-save-${c.id}`}>Save</Button><Button size="xs" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></div>
            </div>
          ) : (
            <p className="whitespace-pre-wrap py-0.5 text-sm leading-relaxed">{c.body}</p>
          )}
          {c.removed && c.mine && <p className="text-xs text-muted-foreground">Removed by the moderators. Only you see it.</p>}
          {c.hidden && c.mine && <p className="text-xs text-muted-foreground">Hidden after reports, until we have looked. Only you see it.</p>}
          {!hidden && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-1 text-xs text-muted-foreground">
              <Votes target={c.id} score={c.score} myVote={c.myVote} size="sm" onChange={(score, myVote) => onChange((l) => withComment(l, c.id, { score, myVote }))} />
              {canReply && <button type="button" className="inline-flex items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground" onClick={() => forum.named(() => setReplying(true))} data-testid={`forum-reply-${c.id}`}><MessageSquare className="size-3.5" />Reply</button>}
              {!canReply && !post.locked && c.depth + 1 >= DEPTH_MAX && <span>Answer higher up: the thread is as deep as it goes.</span>}
              <CommentMenu
                mine={c.mine} staff={forum.staff} removed={!!c.removed}
                onEdit={() => setEditing(c.body)} onDelete={() => setDeleting(true)} onReport={() => report({ kind: 'reply', ref: c.id, name: c.by?.name })} onMod={(a) => void mod(a)} id={c.id}
              />
            </div>
          )}
          {replying && <div className="pb-2"><CommentBox forum={forum} postId={post.id} parent={c.id} onAdded={onAdded} onCancel={() => setReplying(false)} placeholder={`Reply to ${c.by?.name ?? 'this comment'}`} testId={`forum-reply-box-${c.id}`} autoFocus /></div>}
          {node.children.map((n) => <CommentBranch key={n.comment.id} node={n} post={post} forum={forum} onChange={onChange} onAdded={onAdded} report={report} />)}
        </div>
      )}
      <ConfirmDialog
        open={deleting} onOpenChange={setDeleting} title="Delete this comment?" confirmLabel="Delete comment"
        description={<p>{node.children.length > 0 ? 'The answers stay; your comment shows as [deleted] above them.' : 'The comment is deleted for everybody.'}</p>}
        onConfirm={async () => { await deleteForumComment(c.id); onChange((l) => (node.children.length > 0 ? withComment(l, c.id, { deleted: true, body: '', by: null }) : l.filter((o) => o.id !== c.id))); toast('Comment deleted.', 'success') }}
      />
    </div>
  )
}

function CommentMenu({ id, mine, staff, removed, onEdit, onDelete, onReport, onMod }: { id: string; mine: boolean; staff: boolean; removed: boolean; onEdit(): void; onDelete(): void; onReport(): void; onMod(a: ModAction): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="More" className="grid size-6 place-items-center rounded hover:bg-muted hover:text-foreground" data-testid={`forum-comment-menu-${id}`}><Ellipsis className="size-4" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {mine && <DropdownMenuItem onSelect={onEdit}><Pencil /> Edit</DropdownMenuItem>}
        {mine && <DropdownMenuItem onSelect={onDelete}><Trash2 /> Delete</DropdownMenuItem>}
        {!mine && <DropdownMenuItem onSelect={onReport} data-testid={`forum-comment-report-${id}`}>Report</DropdownMenuItem>}
        {staff && <DropdownMenuSeparator />}
        {staff && <DropdownMenuItem onSelect={() => onMod(removed ? 'restore' : 'remove')} data-testid={`forum-comment-mod-${id}`}><ShieldCheck /> {removed ? 'Restore' : 'Remove'}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------ writing a post */

type PostKind = 'text' | 'link' | 'pictures' | 'template'

/** a preview this computer made, ready to post: its picture made small (none when it cannot be) */
async function previewInput(made: LinkPreviewMade | null): Promise<PreviewInput | null> {
  if (!made) return null
  let image: string | undefined
  if (made.image) {
    try { image = await shrinkFetched(made.image.type, made.image.data, PREVIEW_PICTURE_SIDE) } catch { image = undefined }
  }
  if (made.kind === 'image' && !image) return null
  return { kind: made.kind, title: made.title, description: made.description, site: made.site, ...(image ? { image } : {}) }
}

function ComposeDialog({ open, forum, topic: startTopic, onClose, onPosted }: { open: boolean; forum: Forum; topic: string | null; onClose(): void; onPosted(p: ForumPost): void }) {
  const onPhone = useOnPhone()
  const cards = offered('postTemplateCard', onPhone)
  const topics = postableTopics(forum.topics, forum.staff)
  const [topic, setTopic] = useState('')
  const [flair, setFlair] = useState('')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<PostKind>('text')
  const [body, setBody] = useState('')
  const [link, setLink] = useState('')
  const [images, setImages] = useState<string[]>([])
  const [listing, setListing] = useState('')
  const [listings, setListings] = useState<MyListing[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [preview, dropPreview] = useLinkPreview(link, open && kind === 'link')

  useEffect(() => {
    if (!open) return
    setTopic(startTopic && topics.some((t) => t.id === startTopic) ? startTopic : '')
    setFlair(''); setTitle(''); setKind('text'); setBody(''); setLink(''); setImages([]); setListing(''); setError('')
    if (cards) void fetchSharing().then((s) => setListings(s.listings.filter((l) => l.status === 'listed' && l.name)), () => undefined)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const flairs = flairsFor(topicOf(forum.topics, topic), forum.staff)
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (!topic) { setError('Choose a topic.'); return }
    const p = titleProblem(title) || forumBodyProblem(body)
    if (p) { setError(p); return }
    if (kind === 'link' && !isHttpsLink(link.trim())) { setError('A link starts with https://'); return }
    if (kind === 'pictures' && images.length === 0) { setError('Add a picture.'); return }
    if (kind === 'template' && !listing) { setError('Choose one of your public templates.'); return }
    setBusy(true)
    setError('')
    const made = kind === 'link' && preview.status === 'ready' && preview.link === link.trim() ? preview.made : null
    void previewInput(made).then((pv) => sendForumPost({
      topic, title: title.trim().replace(/\s+/g, ' '), ...(body.trim() ? { body: body.trim() } : {}), ...(flair ? { flair } : {}),
      ...(kind === 'link' ? { link: link.trim(), ...(pv ? { preview: pv } : {}) } : {}), ...(kind === 'pictures' ? { images } : {}), ...(kind === 'template' ? { listing } : {}),
    })).then((r) => onPosted(r.post), (err) => { if (!forum.nameNeeded(err)) setError(errMsg(err)) }).finally(() => setBusy(false))
  }
  const kinds: { value: PostKind; label: string }[] = [
    { value: 'text', label: 'Text' }, { value: 'link', label: 'Link' }, { value: 'pictures', label: 'Pictures' },
    ...(cards && listings.length > 0 ? [{ value: 'template' as const, label: 'Template' }] : []),
  ]
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="sm:max-w-xl" data-testid="forum-compose">
        <DialogHeader>
          <DialogTitle>New post</DialogTitle>
          <DialogDescription>Everybody in the PA Studio community can read it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={send} className="grid gap-4" autoComplete="off">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Topic" htmlFor="fo-topic">
              <select id="fo-topic" className={cn(select, 'h-9 w-full text-sm')} value={topic} onChange={(e) => { setTopic(e.target.value); setFlair('') }} data-testid="forum-compose-topic">
                <option value="">Choose a topic</option>
                {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field label="Flair (optional)" htmlFor="fo-flair">
              <select id="fo-flair" className={cn(select, 'h-9 w-full text-sm')} value={flair} disabled={flairs.length === 0} onChange={(e) => setFlair(e.target.value)} data-testid="forum-compose-flair">
                <option value="">No flair</option>
                {flairs.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Title" htmlFor="fo-title"><Input id="fo-title" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} data-testid="forum-compose-title" /></Field>
          <Segmented label="What the post carries" size="sm" value={kind} onChange={setKind} options={kinds} />
          {kind === 'link' && (
            <div className="grid gap-2">
              <Field label="Link" htmlFor="fo-link" hint="An article, a blog, a picture or a video (YouTube, Vimeo). Its preview is made on this computer and posted with it.">
                <Input id="fo-link" inputMode="url" value={link} maxLength={POST_LINK_MAX} spellCheck={false} placeholder="https://" onChange={(e) => setLink(e.target.value)} data-testid="forum-compose-link" />
              </Field>
              {preview.status === 'ready' && preview.link === link.trim() && <MadePreview made={preview.made} onRemove={dropPreview} />}
              <PreviewNote state={preview} />
            </div>
          )}
          {kind === 'pictures' && (
            <div className="grid gap-2">
              {images.length > 0 && (
                <ul className="flex flex-wrap gap-3" data-testid="forum-compose-pictures">
                  {images.map((image, i) => (
                    <li key={i} className="relative">
                      <img src={`data:image/jpeg;base64,${image}`} alt={`Picture ${i + 1}`} className="size-20 rounded-md border border-border object-cover" />
                      <button type="button" aria-label={`Remove picture ${i + 1}`} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-border bg-background text-muted-foreground hover:text-foreground" onClick={() => setImages((l) => l.filter((_, n) => n !== i))}><X className="size-3" /></button>
                    </li>
                  ))}
                </ul>
              )}
              <div>
                <PictureButton maxSide={POST_PICTURE_SIDE} disabled={busy || images.length >= POST_PICTURES_MAX} onPick={(b64) => { setImages((l) => (l.length < POST_PICTURES_MAX ? [...l, b64] : l)); setError('') }} onError={setError} testId="forum-compose-picture">
                  <ImagePlus /> {images.length === 0 ? 'Add a picture' : images.length >= POST_PICTURES_MAX ? `${POST_PICTURES_MAX} pictures` : 'Add another'}
                </PictureButton>
              </div>
            </div>
          )}
          {kind === 'template' && (
            <Field label="One of your public templates" htmlFor="fo-listing">
              <select id="fo-listing" className={cn(select, 'h-9 w-full text-sm')} value={listing} onChange={(e) => setListing(e.target.value)} data-testid="forum-compose-listing">
                <option value="">Choose</option>
                {listings.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          <Field label={kind === 'text' ? 'Text' : 'Text (optional)'} htmlFor="fo-body">
            <Textarea id="fo-body" rows={kind === 'text' ? 6 : 3} maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} data-testid="forum-compose-body" />
          </Field>
          {error && <p className="text-sm text-destructive" role="alert" data-testid="forum-compose-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="forum-compose-send">{busy && <Spinner />} Post</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function EditPostDialog({ open, post, forum, onClose, onSaved }: { open: boolean; post: ForumPost; forum: Forum; onClose(): void; onSaved(p: ForumPost): void }) {
  const [body, setBody] = useState(post.body)
  const [link, setLink] = useState(post.link ?? '')
  const [flair, setFlair] = useState(post.flair ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setBody(post.body); setLink(post.link ?? ''); setFlair(post.flair ?? ''); setError('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const flairs = flairsFor(topicOf(forum.topics, post.topic), forum.staff)
  const mayFlair = writerMayChangeFlair(forum.topics, post, forum.staff)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = forumBodyProblem(body)
    if (p) { setError(p); return }
    if (post.link !== null && link.trim() && !isHttpsLink(link.trim())) { setError('A link starts with https://'); return }
    setBusy(true)
    try {
      // another link: its preview is made now (none when the site does not answer)
      const changed = post.link !== null && link.trim() !== post.link && isHttpsLink(link.trim())
      const pv = changed ? await fetchLinkPreview(link.trim()).then((r) => previewInput(r.preview), () => null) : null
      const r = await editForumPost(post.id, { body, ...(post.link !== null ? { link: link.trim() || null, ...(pv ? { preview: pv } : {}) } : {}), ...(mayFlair ? { flair } : {}) })
      onSaved(r.post)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="sm:max-w-xl" data-testid="forum-edit">
        <DialogHeader><DialogTitle>Edit your post</DialogTitle><DialogDescription>The title stays as it is.</DialogDescription></DialogHeader>
        <form onSubmit={(e) => void save(e)} className="grid gap-4">
          {post.link !== null && <Field label="Link" htmlFor="fo-edit-link"><Input id="fo-edit-link" value={link} maxLength={POST_LINK_MAX} onChange={(e) => setLink(e.target.value)} /></Field>}
          {mayFlair && flairs.length > 0 && (
            <Field label="Flair" htmlFor="fo-edit-flair">
              <select id="fo-edit-flair" className={cn(select, 'h-9 w-full text-sm')} value={flair} onChange={(e) => setFlair(e.target.value)}>
                <option value="">No flair</option>
                {flairs.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </Field>
          )}
          <Field label="Text" htmlFor="fo-edit-body"><Textarea id="fo-edit-body" rows={6} maxLength={BODY_MAX} value={body} onChange={(e) => setBody(e.target.value)} data-testid="forum-edit-body" /></Field>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="forum-edit-save">{busy && <Spinner />} Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ a member */

function MemberScreen({ handle, forum, onBack, onOpenPerson }: { handle: string; forum: Forum; onBack(): void; onOpenPerson(handle: string): void }) {
  const [data, setData] = useState<{ member: ForumMember; posts: ForumPost[]; comments: MemberComment[] } | null>(null)
  const [error, setError] = useState('')
  const [part, setPart] = useState<'posts' | 'comments'>('posts')
  useEffect(() => { fetchForumMember(handle).then(setData, (e) => setError(errMsg(e))) }, [handle])
  const back = <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" data-testid="forum-back"><ArrowLeft className="size-4" />Topics</button>
  if (!data) return <div>{back}{error ? <p className="text-sm text-destructive" role="alert">{error}</p> : <Spinner />}</div>
  const m = data.member
  const now = Date.now()
  return (
    <div data-testid="forum-member">
      {back}
      <div className="flex items-start gap-4">
        <Avatar photo={m.photo} name={m.name} className="size-14 text-base" />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">{m.name}{m.staff && <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 text-[11px] font-medium text-primary"><ShieldCheck className="size-3" />Pothipath</span>}</h2>
          <p className="text-sm text-muted-foreground">@{m.handle}{m.headline ? ` · ${m.headline}` : ''}</p>
          <p className="mt-1 text-xs text-muted-foreground" data-testid="forum-member-karma">{karmaText(m.karma)} · {scoreText(m.karma.post)} from posts, {scoreText(m.karma.comment)} from comments · member since {new Date(m.since).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p>
        </div>
        {!m.self && m.named && <Button size="sm" variant="outline" onClick={() => onOpenPerson(m.handle)} data-testid="forum-member-profile">Profile and connecting</Button>}
      </div>
      <div className="mt-5"><Segmented label="Posts or comments" size="sm" value={part} onChange={setPart} options={[{ value: 'posts', label: `Posts (${data.posts.length})` }, { value: 'comments', label: `Comments (${data.comments.length})` }]} /></div>
      {part === 'posts' && (data.posts.length === 0
        ? <p className="mt-4 text-sm text-muted-foreground">No posts yet.</p>
        : <Panel className="mt-3 divide-y divide-border overflow-hidden">{data.posts.map((p) => <PostRow key={p.id} post={p} forum={forum} showTopic onChange={(n) => setData({ ...data, posts: data.posts.map((o) => (o.id === n.id ? n : o)) })} />)}</Panel>)}
      {part === 'comments' && (data.comments.length === 0
        ? <p className="mt-4 text-sm text-muted-foreground">No comments yet.</p>
        : (
          <Panel className="mt-3 divide-y divide-border overflow-hidden">
            {data.comments.map((c) => (
              <button key={c.id} type="button" className="block w-full px-4 py-3 text-left hover:bg-muted/40" onClick={() => forum.openPost(c.post)}>
                <p className="text-xs text-muted-foreground">{topicOf(forum.topics, c.topic)?.name} · on <span className="text-foreground/80">{c.title}</span> · {agoText(c.at, now)} · {scoreText(c.score)} points</p>
                <p className="mt-0.5 line-clamp-2 text-sm">{excerpt(c.body)}</p>
              </button>
            ))}
          </Panel>
        ))}
    </div>
  )
}
