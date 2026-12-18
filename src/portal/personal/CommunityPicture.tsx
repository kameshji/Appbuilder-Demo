/**
 * Community (PA Studio), package C6: pictures. A picture of the community comes from this computer's server as data
 * and is shown as a data: address, never fetched from anywhere else. `Avatar` is somebody's photo, or their initials
 * while there is none; `usePicture` reads one picture by its id; `PostPictures` draws the pictures of a post (one
 * large, several as a small grid); `shrinkPicture` makes a file the person chose small enough to send (drawn to a
 * canvas and saved as JPEG, see postRules).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import { fetchPicture } from './communityApi'
import { PICTURE_SEND_BYTES, PICTURE_TYPES, base64Bytes, dataUrlBase64, fitInside, initials, pictureSrc, pictureSteps } from './postRules'

/** what an <img> shows for the picture with this id; '' while it is read, when there is none or it cannot be read */
export function usePicture(id: string | null | undefined): string {
  const [got, setGot] = useState<{ id: string; src: string } | null>(null)
  useEffect(() => {
    if (!id) return
    let alive = true
    void fetchPicture(id).then((p) => { if (alive) setGot({ id, src: pictureSrc(p) }) }, () => undefined)
    return () => { alive = false }
  }, [id])
  return id && got?.id === id ? got.src : ''
}

/** somebody's photo in a circle; their initials while there is no photo. The name stands beside it, so it says nothing itself. */
export function Avatar({ photo, name, className }: { photo: string | null | undefined; name: string; className?: string }) {
  const src = usePicture(photo)
  return (
    <span className={cn('grid size-9 shrink-0 select-none place-items-center overflow-hidden rounded-full bg-accent text-xs font-medium text-accent-foreground', className)} aria-hidden="true">
      {src ? <img src={src} alt="" className="size-full object-cover" /> : initials(name)}
    </span>
  )
}

/** one picture of a post; nothing while it is read or when it cannot be read. A press opens it large (`onOpen`). */
function PostPicture({ id, alt, className, testId, onOpen }: { id: string; alt: string; className: string; testId: string; onOpen?(): void }) {
  const src = usePicture(id)
  if (!src) return null
  const img = <img src={src} alt={alt} decoding="async" className={className} data-testid={testId} />
  return onOpen ? <button type="button" className="block w-full cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={(e) => { e.stopPropagation(); onOpen() }} aria-label={`${alt}: open large`}>{img}</button> : img
}

/**
 * The pictures of a post: one fills the width of the column (never wider than it is, never taller than most of a
 * screen), two to four as a grid of squares as wide as the column. A press opens a picture large, with the others a
 * step away. `postId` names them for the tests.
 */
export function PostPictures({ ids, by, postId }: { ids: string[]; by: string; postId: string }) {
  const [open, setOpen] = useState<number | null>(null)
  if (ids.length === 0) return null
  const alt = (i: number) => (ids.length === 1 ? `Picture in the post of ${by}` : `Picture ${i + 1} of ${ids.length} in the post of ${by}`)
  return (
    <>
      {ids.length === 1 ? (
        <div className="mt-2 overflow-hidden rounded-md border border-border bg-muted/40">
          <PostPicture id={ids[0]!} alt={alt(0)} className="mx-auto max-h-[min(28rem,70vh)] w-auto max-w-full object-contain" testId={`post-picture-${postId}`} onOpen={() => setOpen(0)} />
        </div>
      ) : (
        <div className="mt-2 grid w-full max-w-xl grid-cols-2 gap-1.5" data-testid={`post-pictures-${postId}`}>
          {ids.map((id, i) => (
            <PostPicture key={id} id={id} alt={alt(i)} className="aspect-square w-full rounded-md border border-border object-cover" testId={`post-picture-${postId}-${i + 1}`} onOpen={() => setOpen(i)} />
          ))}
        </div>
      )}
      <PictureViewer ids={ids} at={open} alt={alt} onAt={setOpen} />
    </>
  )
}

/** one picture large, over the page; the arrows (and the arrow keys) step through the others */
export function PictureViewer({ ids, at, alt, onAt }: { ids: string[]; at: number | null; alt(i: number): string; onAt(i: number | null): void }) {
  const src = usePicture(at === null ? null : ids[at])
  const step = (by: number) => { if (at !== null && ids.length > 1) onAt((at + by + ids.length) % ids.length) }
  return (
    <Dialog open={at !== null} onOpenChange={(o) => { if (!o) onAt(null) }}>
      <DialogContent className="max-w-[calc(100vw-2rem)] gap-2 p-2 sm:max-w-5xl" onKeyDown={(e) => { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1) }} data-testid="picture-viewer">
        <DialogTitle className="sr-only">{at === null ? 'Picture' : alt(at)}</DialogTitle>
        <DialogDescription className="sr-only">{ids.length > 1 ? 'Use the arrows to see the other pictures.' : 'Press Escape to close.'}</DialogDescription>
        <div className="relative grid min-h-40 place-items-center">
          {src ? <img src={src} alt={at === null ? '' : alt(at)} className="max-h-[85vh] w-auto max-w-full rounded object-contain" /> : <Spinner />}
          {ids.length > 1 && (
            <>
              <Button type="button" size="icon" variant="secondary" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full opacity-90" aria-label="Previous picture" onClick={() => step(-1)}><ChevronLeft /></Button>
              <Button type="button" size="icon" variant="secondary" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full opacity-90" aria-label="Next picture" onClick={() => step(1)}><ChevronRight /></Button>
            </>
          )}
        </div>
        {ids.length > 1 && at !== null && <p className="text-center text-xs text-muted-foreground">{at + 1} of {ids.length}</p>}
      </DialogContent>
    </Dialog>
  )
}

const readFile = (file: File): Promise<string> => new Promise((done, failed) => {
  const r = new FileReader()
  r.onload = () => done(typeof r.result === 'string' ? r.result : '')
  r.onerror = () => failed(new Error('This file cannot be read.'))
  r.readAsDataURL(file)
})
const openImage = (src: string): Promise<HTMLImageElement> => new Promise((done, failed) => {
  const img = new Image()
  img.onload = () => done(img)
  img.onerror = () => failed(new Error('This picture cannot be opened. Choose a JPEG, PNG or WebP picture.'))
  img.src = src
})

/**
 * The picture in `file` as the base64 of a JPEG whose long side is at most `maxSide` pixels and which is small enough
 * to send. Throws a sentence for the person when the file is no picture we take or cannot be made small enough.
 */
export async function shrinkPicture(file: File, maxSide: number): Promise<string> {
  if (!PICTURE_TYPES.includes(file.type)) throw new Error('Choose a JPEG, PNG or WebP picture.')
  return shrinkImage(await openImage(await readFile(file)), maxSide)
}

/** a picture this computer fetched (a link's preview: its type and base64) made small the same way */
export async function shrinkFetched(type: string, base64: string, maxSide: number): Promise<string> {
  return shrinkImage(await openImage(`data:${type};base64,${base64}`), maxSide)
}

async function shrinkImage(img: HTMLImageElement, maxSide: number): Promise<string> {
  const canvas = document.createElement('canvas')
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('This picture cannot be made smaller here.')
  for (const step of pictureSteps(maxSide)) {
    const size = fitInside(img.naturalWidth, img.naturalHeight, step.side)
    canvas.width = size.width
    canvas.height = size.height
    pen.fillStyle = '#ffffff' // a JPEG has no see-through parts
    pen.fillRect(0, 0, size.width, size.height)
    pen.drawImage(img, 0, 0, size.width, size.height)
    const b64 = dataUrlBase64(canvas.toDataURL('image/jpeg', step.quality))
    if (b64 && base64Bytes(b64) <= PICTURE_SEND_BYTES) return b64
  }
  throw new Error('This picture is too large to send. Choose a smaller one.')
}

/** a button that lets the person choose one picture; `onPick` gets it made small, `onError` a sentence when it cannot be used */
export function PictureButton({ maxSide, disabled, onPick, onError, children, testId, variant = 'outline' }: { maxSide: number; disabled?: boolean; onPick(base64: string): void; onError(message: string): void; children: ReactNode; testId: string; variant?: 'outline' | 'ghost' }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const chosen = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      const b64 = await shrinkPicture(file, maxSide)
      if (alive.current) onPick(b64)
    } catch (e) {
      if (alive.current) onError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  return (
    <>
      <input
        ref={input} type="file" accept={PICTURE_TYPES.join(',')} className="sr-only" tabIndex={-1} aria-hidden="true" data-testid={`${testId}-file`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void chosen(f) }}
      />
      <Button type="button" size="xs" variant={variant} className={variant === 'ghost' ? 'text-muted-foreground' : undefined} disabled={disabled || busy} onClick={() => input.current?.click()} data-testid={testId}>{busy && <Spinner />}{children}</Button>
    </>
  )
}
