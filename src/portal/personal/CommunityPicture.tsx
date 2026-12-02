/**
 * Community (PA Studio), package C6: pictures. A picture of the community comes from this computer's server as data
 * and is shown as a data: address, never fetched from anywhere else. `Avatar` is somebody's photo, or their initials
 * while there is none; `usePicture` reads one picture by its id; `shrinkPicture` makes a file the person chose small
 * enough to send (drawn to a canvas and saved as JPEG, see postRules).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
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
  const img = await openImage(await readFile(file))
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
export function PictureButton({ maxSide, disabled, onPick, onError, children, testId }: { maxSide: number; disabled?: boolean; onPick(base64: string): void; onError(message: string): void; children: ReactNode; testId: string }) {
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
      <Button type="button" size="xs" variant="outline" disabled={disabled || busy} onClick={() => input.current?.click()} data-testid={testId}>{busy && <Spinner />}{children}</Button>
    </>
  )
}
