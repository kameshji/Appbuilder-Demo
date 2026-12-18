/**
 * Community (PA Studio): a link's preview in a forum post. The preview was made on the writer's computer and its
 * picture travels with the post (CommunityPicture usePicture), so a reader's computer fetches nothing from the link's
 * site by showing it. A video (YouTube, Vimeo) plays in the post only when the reader presses Play: then, and only
 * then, the player is loaded from that site (YouTube's no-cookie address, Vimeo with "do not track").
 *
 *   LinkCard       the preview in an open post: a video, a large picture, or a card with picture, title and words
 *   PreviewThumb   the small square a list shows beside a post's title (its first picture or the preview's)
 *   MadePreview    the preview while writing, from what this computer just fetched (not yet posted)
 *   useLinkPreview fetches the preview of the link being typed, a moment after the typing stops
 */
import { useEffect, useState } from 'react'
import { ExternalLink, Link2, Play, X } from 'lucide-react'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { PictureViewer, usePicture } from './CommunityPicture'
import { fetchLinkPreview, type LinkPreviewMade } from './communityApi'
import type { ForumPreview } from './forumRules'
import { isHttpsLink } from './postRules'

type Video = NonNullable<ForumPreview['video']>

/** the player's address: loaded only after the reader presses Play */
export function playerSrc(v: Video): string {
  return v.provider === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&rel=0&modestbranding=1`
    : `https://player.vimeo.com/video/${encodeURIComponent(v.id)}?autoplay=1&dnt=1`
}
export const hostOf = (link: string): string => { try { return new URL(link).host.replace(/^www\./, '') } catch { return link } }
const providerName = (v: Video) => (v.provider === 'youtube' ? 'YouTube' : 'Vimeo')

/** what the preview shows: the same for a posted one and one being written */
interface Shown { link: string; kind: ForumPreview['kind']; title: string; description: string; site: string; video: Video | null; src: string }

function VideoFrame({ s, testId }: { s: Shown; testId: string }) {
  const [playing, setPlaying] = useState(false)
  const v = s.video!
  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-border" data-testid={testId}>
      <div className="relative aspect-video w-full bg-black">
        {playing ? (
          <iframe
            src={playerSrc(v)} title={s.title || `${providerName(v)} video`} className="absolute inset-0 size-full"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
          />
        ) : (
          <button type="button" className="group absolute inset-0 grid place-items-center outline-none" onClick={(e) => { e.stopPropagation(); setPlaying(true) }} aria-label={`Play ${s.title ? `"${s.title}"` : 'the video'} from ${providerName(v)}`} data-testid={`${testId}-play`}>
            {s.src && <img src={s.src} alt="" decoding="async" className="absolute inset-0 size-full object-cover opacity-90 transition-opacity group-hover:opacity-100" />}
            <span className="relative grid size-14 place-items-center rounded-full bg-black/70 text-white shadow-lg ring-1 ring-white/30 transition-transform group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-white"><Play className="ml-0.5 size-6 fill-current" /></span>
          </button>
        )}
      </div>
      <a href={s.link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted/40" onClick={(e) => e.stopPropagation()}>
        <span className="min-w-0 flex-1">
          {s.title && <span className="line-clamp-2 font-medium leading-snug">{s.title}</span>}
          <span className="block truncate text-xs text-muted-foreground">{providerName(v)}{s.description ? ` · ${s.description}` : ''}</span>
        </span>
        <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </a>
    </div>
  )
}

function PageCard({ s, testId }: { s: Shown; testId: string }) {
  return (
    <a
      href={s.link} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} data-testid={testId}
      className="mt-2 flex flex-col overflow-hidden rounded-lg border border-border transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:flex-row"
    >
      {s.src && <img src={s.src} alt="" decoding="async" className="aspect-[1.91/1] w-full shrink-0 border-b border-border bg-muted object-cover sm:aspect-square sm:w-36 sm:border-b-0 sm:border-r" />}
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 px-3 py-2.5">
        <span className="flex items-center gap-1 truncate text-xs text-muted-foreground"><Link2 className="size-3.5 shrink-0" aria-hidden />{s.site || hostOf(s.link)}</span>
        <span className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{s.title || hostOf(s.link)}</span>
        {s.description && <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{s.description}</span>}
      </span>
    </a>
  )
}

function Preview({ s, testId, onPicture }: { s: Shown; testId: string; onPicture?(): void }) {
  if (s.kind === 'video' && s.video) return <VideoFrame s={s} testId={testId} />
  if (s.kind === 'image' && s.src) {
    return (
      <div className="mt-2 overflow-hidden rounded-md border border-border bg-muted/40" data-testid={testId}>
        <button type="button" className="block w-full cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={(e) => { e.stopPropagation(); onPicture?.() }} aria-label="Open the picture large">
          <img src={s.src} alt={s.title || `Picture from ${hostOf(s.link)}`} decoding="async" className="mx-auto max-h-[min(28rem,70vh)] w-auto max-w-full object-contain" />
        </button>
        <a href={s.link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 border-t border-border px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground" onClick={(e) => e.stopPropagation()}><Link2 className="size-3.5" aria-hidden />{hostOf(s.link)}</a>
      </div>
    )
  }
  return <PageCard s={s} testId={testId} />
}

/** the preview in an open post; a plain link when the gateway kept none */
export function LinkCard({ link, preview, postId }: { link: string; preview: ForumPreview | null | undefined; postId: string }) {
  const src = usePicture(preview?.image)
  const [large, setLarge] = useState<number | null>(null)
  if (!preview) {
    return (
      <p className="mt-2 text-sm">{isHttpsLink(link) ? <a className="inline-flex max-w-full items-center gap-1 break-all text-primary underline-offset-2 hover:underline" href={link} target="_blank" rel="noopener noreferrer"><Link2 className="size-3.5 shrink-0" />{link}</a> : link}</p>
    )
  }
  const s: Shown = { link, kind: preview.kind, title: preview.title, description: preview.description, site: preview.site, video: preview.video, src }
  return (
    <>
      <Preview s={s} testId={`forum-preview-${postId}`} onPicture={() => setLarge(0)} />
      {preview.kind === 'image' && preview.image && <PictureViewer ids={[preview.image]} at={large} alt={() => preview.title || `Picture from ${hostOf(link)}`} onAt={setLarge} />}
    </>
  )
}

/** the small square beside a post's title in a list: its first picture, else its preview's (a video with a play mark) */
export function PreviewThumb({ image, video, className }: { image: string | null | undefined; video?: boolean; className?: string }) {
  const src = usePicture(image)
  if (!image) return null
  return (
    <span className={cn('relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-muted sm:size-20', className)} aria-hidden="true">
      {src && <img src={src} alt="" decoding="async" className="size-full object-cover" />}
      {video && <span className="absolute grid size-7 place-items-center rounded-full bg-black/65 text-white"><Play className="ml-px size-3.5 fill-current" /></span>}
    </span>
  )
}

/** the preview while writing, before it is posted; `onRemove` posts the link without it */
export function MadePreview({ made, onRemove }: { made: LinkPreviewMade; onRemove(): void }) {
  const s: Shown = {
    link: made.url, kind: made.kind, title: made.title, description: made.description, site: made.site, video: made.video,
    src: made.image ? `data:${made.image.type};base64,${made.image.data}` : '',
  }
  return (
    <div className="relative" data-testid="forum-compose-preview">
      <Preview s={s} testId="forum-compose-preview-card" />
      <button type="button" className="absolute right-1.5 top-3.5 grid size-6 place-items-center rounded-full border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground" aria-label="Post the link without its preview" onClick={onRemove} data-testid="forum-compose-preview-remove"><X className="size-3.5" /></button>
    </div>
  )
}

export type PreviewState = { status: 'none' } | { status: 'loading'; link: string } | { status: 'ready'; link: string; made: LinkPreviewMade } | { status: 'failed'; link: string; message: string } | { status: 'removed'; link: string }

/** the preview of `link`, fetched by this computer a moment after it stops changing */
export function useLinkPreview(link: string, enabled: boolean): [PreviewState, () => void] {
  const [state, setState] = useState<PreviewState>({ status: 'none' })
  const want = link.trim()
  useEffect(() => {
    if (!enabled || !isHttpsLink(want)) { setState({ status: 'none' }); return }
    let alive = true
    setState((s) => (s.status !== 'none' && 'link' in s && s.link === want ? s : { status: 'loading', link: want }))
    const timer = setTimeout(() => {
      fetchLinkPreview(want).then(
        (r) => { if (alive) setState((s) => (s.status === 'removed' && s.link === want ? s : { status: 'ready', link: want, made: r.preview })) },
        (e) => { if (alive) setState({ status: 'failed', link: want, message: e instanceof Error ? e.message : String(e) }) },
      )
    }, 600)
    return () => { alive = false; clearTimeout(timer) }
  }, [want, enabled])
  return [state, () => setState((s) => ('link' in s ? { status: 'removed', link: s.link } : s))]
}

/** a line under the link field while the preview is made or when there is none */
export function PreviewNote({ state }: { state: PreviewState }) {
  if (state.status === 'loading') return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Spinner className="size-3" />Making the preview…</p>
  if (state.status === 'failed') return <p className="text-xs text-muted-foreground" data-testid="forum-compose-preview-failed">No preview: {state.message} The link is posted as it is.</p>
  if (state.status === 'removed') return <p className="text-xs text-muted-foreground">The link is posted without a preview.</p>
  return null
}
