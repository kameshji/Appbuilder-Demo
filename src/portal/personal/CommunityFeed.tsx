/**
 * Community (PA Studio), package C6: posts. The Feed tab (a composer, the switch between the people I know and
 * everybody, the posts, "Show more"), one post with its likes and comments (`PostCard`), a list of posts read page by
 * page (`PostList`) and a person's posts on their profile (`PersonPosts`). Nothing is read on a timer: the list is read
 * when it opens, after posting and when the person asks for more. What other people wrote is always shown as plain
 * text, never as HTML; a link can be clicked only when it starts with https:// and opens outside the app. The server
 * decides what is allowed (a new account posts less each day, a suspended one not at all) and its words are shown.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Heart, ImagePlus, LayoutTemplate, MessageSquare, Newspaper } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog, Empty, Panel, errMsg, useToast } from '../kit'
import { Avatar, PictureButton, usePicture } from './CommunityPicture'
import { reportLink, useReport } from './CommunityReport'
import {
  deleteComment, deletePost, fetchFeed, fetchPost, fetchPostsOf, fetchSharing, installListing, likePost, sendComment, sendPost,
  type FeedScope, type MyListing, type Post, type PostComment, type PostPage, type Visibility,
} from './communityApi'
import { ADD_ON_COMPUTER, offered } from './phoneRules'
import { useAwayFromHome, useOnPhone } from './useOnPhone'
import { COMMENT_MAX, POST_LINK_MAX, POST_MAX, POST_PICTURE_SIDE, addPage, agoText, commentProblem, commentsLabel, isHttpsLink, lastStamp, likeLabel, postProblem, type ReportTarget } from './postRules'
import { assetKindLabel } from './shareRules'

const select = 'h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/30'
const POST_VISIBILITY: Record<Visibility, string> = { public: 'Everybody', connections: 'Connections' }

/* ------------------------------------------------------------------ one post */

/** who wrote something: the name and the handle, which open the person */
function Writer({ by, onOpenPerson, testId }: { by: { handle: string; name: string }; onOpenPerson(handle: string): void; testId: string }) {
  return (
    <button type="button" className="max-w-full truncate text-left text-sm underline-offset-2 hover:underline" onClick={() => onOpenPerson(by.handle)} data-testid={testId}>
      <span className="font-medium">{by.name}</span> <span className="text-xs text-muted-foreground">@{by.handle}</span>
    </button>
  )
}

/**
 * One post. `onChange`: the post as it stands now (likes, comments); `onGone`: it was deleted. `startOpen`: its
 * comments are open from the start.
 */
export function PostCard({ post: p, startOpen = false, onChange, onGone, onOpenPerson, report }: {
  post: Post; startOpen?: boolean; onChange(post: Post): void; onGone(id: string): void; onOpenPerson(handle: string): void; report(target: ReportTarget): void
}) {
  const { toast, fail } = useToast()
  const [open, setOpen] = useState(startOpen)
  const [comments, setComments] = useState<PostComment[] | null>(null)
  const [commentsError, setCommentsError] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [liking, setLiking] = useState(false)
  const [ask, setAsk] = useState<{ what: 'post' } | { what: 'comment'; id: string } | null>(null)
  const [adding, setAdding] = useState<'idle' | 'busy' | 'done'>('idle')
  const alive = useRef(true)
  const changed = useRef(onChange)
  changed.current = onChange
  const picture = usePicture(p.image)
  const takes = offered('takeTemplate', useOnPhone())
  const now = Date.now()

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // the comments are read when they are opened; with them comes the post as it stands now
  useEffect(() => {
    if (!open) return
    let on = true
    void fetchPost(p.id).then(
      (r) => { if (!on) return; setComments(r.comments); setCommentsError(''); changed.current(r.post) },
      (e) => { if (on) setCommentsError(errMsg(e)) },
    )
    return () => { on = false }
  }, [open, p.id])

  const like = async () => {
    setLiking(true)
    try {
      const r = await likePost(p.id, !p.liked)
      if (alive.current) onChange({ ...p, likes: r.likes, liked: r.liked })
    } catch (e) {
      fail(e)
    } finally {
      if (alive.current) setLiking(false)
    }
  }
  const comment = async (e: FormEvent) => {
    e.preventDefault()
    const problem = commentProblem(draft)
    if (problem) { setError(problem); return }
    setSending(true)
    setError('')
    try {
      const r = await sendComment(p.id, draft.trim())
      if (!alive.current) return
      setComments((c) => [...(c ?? []), r.comment])
      setDraft('')
      onChange({ ...p, comments: p.comments + 1 })
    } catch (err) {
      if (alive.current) setError(errMsg(err))
    } finally {
      if (alive.current) setSending(false)
    }
  }
  const add = async () => {
    if (!p.listing) return
    setAdding('busy')
    try {
      await installListing(p.listing.id)
      if (alive.current) setAdding('done')
      toast('Added to your templates', 'success')
    } catch (e) {
      if (alive.current) setAdding('idle')
      fail(e)
    }
  }

  return (
    <article className="px-4 py-4" data-testid={`post-${p.id}`}>
      <div className="flex items-start gap-3">
        <Avatar photo={p.by.photo} name={p.by.name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Writer by={p.by} onOpenPerson={onOpenPerson} testId={`post-by-${p.id}`} />
            <time className="text-xs text-muted-foreground" dateTime={p.at}>{agoText(p.at, now)}</time>
            {p.visibility === 'connections' && <span className="text-xs text-muted-foreground">For connections</span>}
          </div>
          {p.hidden && <p className="mt-1 text-xs text-destructive" data-testid={`post-hidden-${p.id}`}>Hidden after reports. Only you see it.</p>}
          <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]" data-testid={`post-text-${p.id}`}>{p.body}</p>
          {p.link && (
            <p className="mt-1 break-all text-sm">
              {isHttpsLink(p.link) ? <a className="text-primary underline-offset-2 hover:underline" href={p.link} target="_blank" rel="noopener noreferrer" data-testid={`post-link-${p.id}`}>{p.link}</a> : p.link}
            </p>
          )}
          {picture && <img src={picture} alt={`Picture in the post of ${p.by.name}`} className="mt-2 max-h-96 max-w-full rounded-md border border-border" data-testid={`post-picture-${p.id}`} />}
          {p.listing && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-background px-3 py-2" data-testid={`post-listing-${p.id}`}>
              <LayoutTemplate className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <span className="sr-only">Public template: </span>
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{p.listing.name}</span> <Badge variant="outline">{assetKindLabel(p.listing.kind)}</Badge>
              </div>
              {p.mine ? <span className="text-xs text-muted-foreground">Yours</span>
                : adding === 'done' ? <span className="text-xs text-muted-foreground">Added to your templates</span>
                  : !takes ? <span className="text-xs text-muted-foreground" data-testid={`post-listing-on-computer-${p.id}`}>{ADD_ON_COMPUTER}</span>
                  : <Button size="xs" disabled={adding === 'busy'} onClick={() => void add()} data-testid={`post-listing-install-${p.id}`}>{adding === 'busy' && <Spinner />} Add to my templates</Button>}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="xs" variant={p.liked ? 'secondary' : 'outline'} aria-pressed={p.liked} disabled={liking} onClick={() => void like()} data-testid={`post-like-${p.id}`}>
              <Heart className={p.liked ? 'fill-current' : undefined} /> {likeLabel(p.likes, p.liked)}
            </Button>
            <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid={`post-comments-${p.id}`}><MessageSquare /> {commentsLabel(p.comments)}</Button>
            <span className="flex-1" />
            {p.mine
              ? <button type="button" className={reportLink} onClick={() => setAsk({ what: 'post' })} data-testid={`post-delete-${p.id}`}>Delete</button>
              : <button type="button" className={reportLink} onClick={() => report({ kind: 'post', ref: p.id, name: p.by.name })} data-testid={`post-report-${p.id}`}>Report</button>}
          </div>

          {open && (
            <div className="mt-3 border-t border-border pt-3" data-testid={`post-comment-list-${p.id}`}>
              {commentsError && <p className="mb-2 text-sm text-destructive" role="alert">{commentsError}</p>}
              {!comments ? (!commentsError && <Spinner />) : comments.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : (
                <ul className="grid gap-3">
                  {comments.map((c) => (
                    <li key={c.id} className="flex items-start gap-2" data-testid={`comment-${c.id}`}>
                      <Avatar photo={c.by.photo} name={c.by.name} className="size-7 text-[10px]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <Writer by={c.by} onOpenPerson={onOpenPerson} testId={`comment-by-${c.id}`} />
                          <time className="text-xs text-muted-foreground" dateTime={c.at}>{agoText(c.at, now)}</time>
                        </div>
                        <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{c.body}</p>
                        <div className="mt-0.5 flex gap-3">
                          {c.canDelete && <button type="button" className={reportLink} onClick={() => setAsk({ what: 'comment', id: c.id })} data-testid={`comment-delete-${c.id}`}>Delete</button>}
                          {!c.mine && <button type="button" className={reportLink} onClick={() => report({ kind: 'comment', ref: c.id, name: c.by.name })} data-testid={`comment-report-${c.id}`}>Report</button>}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <form className="mt-3 flex items-end gap-2" onSubmit={(e) => void comment(e)}>
                <label htmlFor={`cm-comment-${p.id}`} className="sr-only">Comment on the post of {p.by.name}</label>
                <Textarea id={`cm-comment-${p.id}`} rows={1} maxLength={COMMENT_MAX} value={draft} placeholder="Write a comment" className="max-h-32 min-h-9 resize-none" onChange={(e) => setDraft(e.target.value)} data-testid={`comment-body-${p.id}`} />
                <Button type="submit" size="sm" disabled={sending || !draft.trim()} data-testid={`comment-send-${p.id}`}>{sending && <Spinner />} Comment</Button>
              </form>
              {error && <p className="mt-2 text-sm text-destructive" role="alert" data-testid={`comment-error-${p.id}`}>{error}</p>}
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={ask !== null} onOpenChange={(o) => { if (!o) setAsk(null) }} title={ask?.what === 'comment' ? 'Delete comment' : 'Delete post'} confirmLabel="Delete"
        description={<p>{ask?.what === 'comment' ? 'Delete this comment? It cannot be brought back.' : 'Delete this post with its likes and comments? It cannot be brought back.'}</p>}
        onConfirm={async () => {
          if (!ask) return
          if (ask.what === 'post') {
            await deletePost(p.id)
            toast('Post deleted.', 'success')
            onGone(p.id)
            return
          }
          await deleteComment(ask.id)
          if (!alive.current) return
          setComments((c) => (c ? c.filter((x) => x.id !== ask.id) : c))
          onChange({ ...p, comments: Math.max(0, p.comments - 1) })
        }}
      />
    </article>
  )
}

/* ------------------------------------------------------------------ a list of posts */

/**
 * Posts read page by page. `load` reads the newest page, or the page before a stamp; `stamp` goes up when the list is
 * to be read again from the top. `quiet`: nothing at all is drawn while there is nothing to show (a person's profile).
 * `skip`: a post that is already shown somewhere else.
 */
export function PostList({ load, stamp = 0, empty, heading, quiet = false, skip, className, onOpenPerson }: {
  load(before?: number): Promise<PostPage>; stamp?: number; empty: ReactNode; heading?: ReactNode; quiet?: boolean; skip?: string | null; className?: string; onOpenPerson(handle: string): void
}) {
  const [posts, setPosts] = useState<Post[] | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const loadNo = useRef(0)
  const alive = useRef(true)
  // a post that enough people reported is hidden for everybody, so it leaves the list
  const reporting = useReport((t, hidden) => { if (hidden && t.kind === 'post') setPosts((l) => (l ? l.filter((p) => p.id !== t.ref) : l)) })

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    const no = ++loadNo.current
    void load().then(
      (page) => { if (alive.current && no === loadNo.current) { setPosts(page.posts); setMore(page.more); setError('') } },
      (e) => { if (alive.current && no === loadNo.current) setError(errMsg(e)) },
    )
  }, [load, stamp, attempt])

  const showMore = async () => {
    const from = posts ? lastStamp(posts) : null
    if (from === null || busy) return
    const no = ++loadNo.current
    setBusy(true)
    try {
      const page = await load(from)
      if (!alive.current || no !== loadNo.current) return
      setPosts((l) => addPage(l ?? [], page))
      setMore(page.more)
      setError('')
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  if (!posts) {
    if (quiet) return null
    return error
      ? <div><p className="text-sm text-destructive" role="alert" data-testid="posts-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div>
      : <Spinner />
  }
  const list = skip ? posts.filter((p) => p.id !== skip) : posts
  if (list.length === 0 && !more) return quiet ? null : <>{empty}{reporting.dialog}</>
  return (
    <div className={className}>
      {heading}
      {list.length > 0 && (
        <Panel className="divide-y divide-border" data-testid="post-list">
          {list.map((p) => (
            <PostCard
              key={p.id} post={p} onOpenPerson={onOpenPerson} report={reporting.report}
              onChange={(now) => setPosts((l) => (l ? l.map((x) => (x.id === now.id ? now : x)) : l))}
              onGone={(id) => setPosts((l) => (l ? l.filter((x) => x.id !== id) : l))}
            />
          ))}
        </Panel>
      )}
      {error && <p className="mt-2 text-sm text-destructive" role="alert" data-testid="posts-error">{error}</p>}
      {more && <div className="mt-3 text-center"><Button size="sm" variant="outline" disabled={busy} onClick={() => void showMore()} data-testid="posts-more">{busy && <Spinner />} Show more</Button></div>}
      {reporting.dialog}
    </div>
  )
}

/** the posts of one person, on their profile; nothing is drawn when they show none */
export function PersonPosts({ handle, onOpenPerson }: { handle: string; onOpenPerson(handle: string): void }) {
  const load = useCallback((before?: number) => fetchPostsOf(handle, before), [handle])
  // away from home posts are not read
  if (useAwayFromHome()) return null
  return <PostList load={load} quiet empty={null} className="mt-5" heading={<h3 className="mb-1.5 text-xs font-medium text-muted-foreground" data-testid="community-person-posts">Posts</h3>} onOpenPerson={onOpenPerson} />
}

/* ------------------------------------------------------------------ writing a post */

function Composer({ onPosted }: { onPosted(post: Post): void }) {
  const [body, setBody] = useState('')
  const [link, setLink] = useState('')
  const [image, setImage] = useState<string | null>(null)
  const [listing, setListing] = useState('')
  const [visibility, setVisibility] = useState<Visibility>('public')
  const [listings, setListings] = useState<MyListing[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // a phone posts text, a link and a picture; the card of a template is added on the computer
  const cards = offered('postTemplateCard', useOnPhone())

  // my public templates, one of which a post can carry as a card; without them the choice is not shown
  useEffect(() => {
    if (!cards) return
    let alive = true
    void fetchSharing().then((s) => { if (alive) setListings(s.listings.filter((l) => l.status === 'listed' && l.name)) }, () => undefined)
    return () => { alive = false }
  }, [cards])

  const send = async (e: FormEvent) => {
    e.preventDefault()
    const problem = postProblem({ body, link })
    if (problem) { setError(problem); return }
    setBusy(true)
    setError('')
    try {
      const r = await sendPost({ body: body.trim(), visibility, ...(link.trim() ? { link: link.trim() } : {}), ...(listing ? { listing } : {}), ...(image ? { image } : {}) })
      setBody(''); setLink(''); setImage(null); setListing('')
      onPosted(r.post)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel className="mb-4 p-4">
      <form onSubmit={(e) => void send(e)} className="grid gap-2" autoComplete="off" data-testid="post-composer">
        <label htmlFor="cm-post-body" className="sr-only">Your post</label>
        <Textarea id="cm-post-body" rows={3} maxLength={POST_MAX} value={body} placeholder="Write a post" onChange={(e) => setBody(e.target.value)} data-testid="post-body" />
        <label htmlFor="cm-post-link" className="sr-only">Link (optional)</label>
        <Input id="cm-post-link" inputMode="url" value={link} maxLength={POST_LINK_MAX} spellCheck={false} placeholder="Link (optional), starting with https://" onChange={(e) => setLink(e.target.value)} data-testid="post-link" />
        {image && (
          <div className="flex items-start gap-3">
            <img src={`data:image/jpeg;base64,${image}`} alt="The picture of your post" className="max-h-40 max-w-[60%] rounded-md border border-border" data-testid="post-picture-preview" />
            <button type="button" className={reportLink} disabled={busy} onClick={() => setImage(null)} data-testid="post-picture-remove">Remove picture</button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <PictureButton maxSide={POST_PICTURE_SIDE} disabled={busy} onPick={(b64) => { setImage(b64); setError('') }} onError={setError} testId="post-picture-add"><ImagePlus /> {image ? 'Change picture' : 'Add a picture'}</PictureButton>
          {cards && listings.length > 0 && (
            <select aria-label="A card of one of your public templates" className={`${select} max-w-48`} value={listing} onChange={(e) => setListing(e.target.value)} data-testid="post-listing">
              <option value="">No template card</option>
              {listings.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          )}
          <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            Seen by
            <select aria-label="Who sees this post" className={select} value={visibility} onChange={(e) => setVisibility(e.target.value === 'connections' ? 'connections' : 'public')} data-testid="post-visibility">
              <option value="public">{POST_VISIBILITY.public}</option>
              <option value="connections">{POST_VISIBILITY.connections}</option>
            </select>
          </label>
          <Button type="submit" size="sm" disabled={busy || !body.trim()} data-testid="post-submit">{busy && <Spinner />} Post</Button>
        </div>
        {error && <p className="text-sm text-destructive" role="alert" data-testid="post-error">{error}</p>}
      </form>
    </Panel>
  )
}

/* ------------------------------------------------------------------ the Feed tab */

const SCOPE_LABEL: Record<FeedScope, string> = { known: 'People I know', public: 'Everybody' }

/** `focus`: a post of mine that a notice named; it stands on top with its comments open */
export function FeedTab({ focus, onOpenPerson }: { focus: string | null; onOpenPerson(handle: string): void }) {
  const { toast, fail } = useToast()
  const [scope, setScope] = useState<FeedScope>('known')
  const [stamp, setStamp] = useState(0)
  const [pinned, setPinned] = useState<Post | null>(null)
  const load = useCallback((before?: number) => fetchFeed(scope, before), [scope])
  const reporting = useReport()
  // away from home nothing is posted (the tab itself is not offered then either)
  const away = useAwayFromHome()

  useEffect(() => {
    setPinned(null)
    if (!focus) return
    let alive = true
    void fetchPost(focus).then((r) => { if (alive) setPinned(r.post) }, (e) => { if (alive) fail(e) })
    return () => { alive = false }
  }, [focus, fail])

  return (
    <div data-testid="community-feed">
      {!away && <Composer onPosted={() => { toast('Posted.', 'success'); setStamp((s) => s + 1) }} />}
      {pinned && (
        <section className="mb-4" data-testid="post-focus">
          <h2 className="mb-2 text-sm font-semibold">Your post</h2>
          <Panel><PostCard post={pinned} startOpen onChange={setPinned} onGone={() => setPinned(null)} onOpenPerson={onOpenPerson} report={reporting.report} /></Panel>
        </section>
      )}
      <div className="mb-3 inline-flex gap-0.5 rounded-md border border-border p-0.5" role="group" aria-label="Whose posts are shown">
        {(['known', 'public'] as const).map((s) => (
          <Button key={s} size="xs" variant={scope === s ? 'secondary' : 'ghost'} aria-pressed={scope === s} onClick={() => setScope(s)} data-testid={`feed-scope-${s}`}>{SCOPE_LABEL[s]}</Button>
        ))}
      </div>
      <PostList
        key={scope} load={load} stamp={stamp} skip={pinned?.id} onOpenPerson={onOpenPerson}
        empty={scope === 'known'
          ? <div data-testid="feed-empty"><Empty icon={Newspaper} title="Nothing here yet" description="Posts of the people you are connected with show up here." action={<Button size="sm" variant="outline" onClick={() => setScope('public')} data-testid="feed-empty-public">Everybody</Button>} /></div>
          : <div data-testid="feed-empty"><Empty icon={Newspaper} title="Nothing here yet" description="Nobody has written a public post yet." /></div>}
      />
      {reporting.dialog}
    </div>
  )
}
