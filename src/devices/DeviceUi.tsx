/**
 * Small pieces every UI component that uses a device shares (sources.ts, permissions.ts):
 *  - SourcePicker: "This device" or the linked phone, shown on the computer only when a phone is linked or was chosen;
 *  - DeviceNotice: what went wrong (refused, missing, needs HTTPS, phone not linked), with "Try again" and, where it
 *    helps, a switch to the other source.
 */
import { RotateCw, Smartphone, Monitor } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useDeviceSources, type SourceChoice, type SourceKind } from './sources'
import { useComputerLink } from './phone-link'
import type { LinkKind } from './link-protocol'

/** the linked phone's name when it shares this kind now, else null */
export function useLinkedPhone(kind: LinkKind): string | null {
  return useComputerLink((s) => (s.phase === 'connected' && s.link?.kinds.includes(kind) ? s.link.deviceName : null))
}

export function SourcePicker({ kind, dark = false, className }: { kind: SourceKind; dark?: boolean; className?: string }) {
  const phone = useLinkedPhone(kind)
  const choice = useDeviceSources((s) => s.choice[kind])
  const choose = useDeviceSources((s) => s.choose)
  if (!phone && choice !== 'phone') return null
  const item = (c: SourceChoice, label: string, Icon: typeof Monitor) => (
    <button
      type="button"
      aria-pressed={choice === c}
      onClick={() => choose(kind, c)}
      data-testid={`source-${kind}-${c}`}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors',
        dark ? (choice === c ? 'bg-white text-black' : 'text-white/80 hover:bg-white/10') : (choice === c ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'),
      )}
    >
      <Icon className="size-3.5" /> {label}
    </button>
  )
  return (
    <div role="group" aria-label={`${kind[0]!.toUpperCase()}${kind.slice(1)} source`} className={cn('inline-flex gap-0.5 rounded-lg p-0.5', dark ? 'bg-white/15' : 'bg-muted', className)}>
      {item('this', 'This device', Monitor)}
      {item('phone', phone ?? 'Phone (not linked)', Smartphone)}
    </div>
  )
}

export function DeviceNotice({ message, onRetry, kind, dark = false, testId }: { message: string; onRetry?: () => void; kind?: SourceKind; dark?: boolean; testId?: string }) {
  const choice = useDeviceSources((s) => (kind ? s.choice[kind] : 'this'))
  const choose = useDeviceSources((s) => s.choose)
  return (
    <div role="alert" data-testid={testId} className={cn('flex flex-col items-center gap-3 rounded-lg p-4 text-center text-sm', dark ? 'bg-white/90 text-black' : 'border bg-card text-foreground')}>
      <p>{message}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry && <Button type="button" size="sm" variant="outline" onClick={onRetry} data-testid={testId ? `${testId}-retry` : undefined}><RotateCw /> Try again</Button>}
        {kind && choice === 'phone' && <Button type="button" size="sm" variant="ghost" onClick={() => choose(kind, 'this')}>Use this device</Button>}
      </div>
    </div>
  )
}
