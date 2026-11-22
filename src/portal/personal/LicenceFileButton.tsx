/**
 * "Choose your licence file": the file from the sign-up page (personal-licence.json), or a new one after an upgrade
 * (D90). The page only reads the chosen file and hands it to the server, which checks its signature and asks the
 * licence service before it keeps it.
 */
import { useRef, useState, type ReactNode } from 'react'
import { FileKey } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { errMsg } from '../kit'
import { sendLicenceFile, type PersonalView } from './api'

/** the text of a chosen file as the server expects it; null when it is not even JSON (or far too large) */
export function licenceFileContent(text: string): unknown | null {
  if (text.length > 64_000) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export function LicenceFileButton({ onDone, onError, children, variant = 'default', size, className, testId = 'licence-file' }: {
  onDone(v: PersonalView): void
  onError(message: string): void
  children?: ReactNode
  variant?: 'default' | 'outline'
  size?: 'sm'
  className?: string
  testId?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const picked = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      const file = licenceFileContent(await f.text())
      if (file === null) throw new Error('That is not a licence file of Appbuilder Personal (personal-licence.json).')
      onDone(await sendLicenceFile(file))
    } catch (e) {
      onError(errMsg(e))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" className="hidden" data-testid={`${testId}-input`} onChange={(e) => void picked(e.target.files?.[0])} />
      <Button type="button" variant={variant} size={size} className={className} disabled={busy} onClick={() => input.current?.click()} data-testid={testId}>
        <FileKey /> {busy ? 'Checking the licence...' : (children ?? 'Choose your licence file')}
      </Button>
    </>
  )
}
