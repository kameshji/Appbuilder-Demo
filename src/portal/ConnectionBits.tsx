import { useMemo, useState } from 'react'
import { Bot, Cable, Code2, CreditCard, Database, ExternalLink, FileSpreadsheet, FileText, Flame, Globe, HardDrive, Info, LayoutList, Mail, MessageCircle, Plus, Search, Server, Sheet, ShoppingBag, Webhook, Zap, type LucideIcon } from 'lucide-react'
import type { ConnectionRef, ConnectorKind } from '@/platform'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { CONNECTOR_PRESETS, PRESET_CATEGORIES, searchPresets, type ConnectorPreset, type PresetCategory } from './connectorPresets'
import { isOnePerson } from './personal/onePerson'

/** PA Studio has no admin console: outgoing email is set in Settings */
const placeOf = (note: string): string => (isOnePerson() ? note.replaceAll('Admin console > Email', 'Settings > Email').replaceAll("the install's mail relay", 'the outgoing email of PA Studio') : note)

export const CONNECTOR_INFO: Record<ConnectorKind, { label: string; icon: LucideIcon }> = {
  mysql: { label: 'MySQL / MariaDB', icon: Database },
  gsheets: { label: 'Google Sheets', icon: Sheet },
  files: { label: 'Data files', icon: HardDrive },
  'php-gateway': { label: 'PHP gateway', icon: Server },
  'local-csv': { label: 'Local CSV', icon: FileText },
  rest: { label: 'REST API', icon: Globe },
  postgres: { label: 'PostgreSQL', icon: Database },
  sqlserver: { label: 'SQL Server', icon: Server },
  supabase: { label: 'Supabase', icon: Zap },
  firebase: { label: 'Firebase', icon: Flame },
  excel: { label: 'Excel file', icon: FileSpreadsheet },
  http: { label: 'HTTP API', icon: Webhook },
  email: { label: 'Email', icon: Mail },
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
}
export const connectorInfo = (k: ConnectorKind) => CONNECTOR_INFO[k] ?? { label: String(k), icon: Cable }

/** Default / device-only badges for a connection reference. */
export function ConnectionFlags({ conn }: { conn: ConnectionRef | undefined }) {
  if (!conn) return null
  return (
    <>
      {conn.isDefault && <Badge variant="secondary" data-testid="badge-default">Default</Badge>}
      {conn.scope === 'device' && <Badge variant="outline" title="Stays on this machine: never synced or exposed beyond it" data-testid="badge-device-only"><HardDrive /> Device only</Badge>}
    </>
  )
}

/** Connections a new table may live in. */
export const TABLE_HOSTS: ConnectorKind[] = ['postgres', 'mysql', 'gsheets', 'files']

/* ------------------------------------------------------------------ "Start from a common service" */

const CATEGORY_ICON: Record<PresetCategory, LucideIcon> = {
  AI: Bot, Messaging: MessageCircle, Email: Mail, Payments: CreditCard, Productivity: LayoutList, Developer: Code2, CRM: ShoppingBag, Storage: HardDrive,
}

/** first step of a new connection: a searchable grid of common services, by category, and "Blank connection" */
export function PresetPicker({ onPick, onBlank }: { onPick(p: ConnectorPreset): void; onBlank(): void }) {
  const [q, setQ] = useState('')
  const found = useMemo(() => searchPresets(q, CONNECTOR_PRESETS), [q])
  return (
    <div className="grid gap-3" data-testid="preset-picker">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search services" aria-label="Search services" className="pl-8" data-testid="preset-search" />
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onBlank} data-testid="preset-blank"><Plus /> Blank connection</Button>
      </div>
      <div className="grid max-h-[55vh] gap-3 overflow-auto pr-1">
        {PRESET_CATEGORIES.map((c) => {
          const items = found.filter((p) => p.category === c.key)
          if (!items.length) return null
          const I = CATEGORY_ICON[c.key]
          return (
            <section key={c.key} className="grid gap-1.5" aria-label={c.label}>
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><I className="size-3.5" />{c.label}</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {items.map((p) => (
                  <button key={p.key} type="button" onClick={() => onPick(p)} data-testid={`preset-${p.key}`}
                    className={cn('flex flex-col items-start gap-0.5 rounded-lg border border-border p-2.5 text-left text-xs outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40')}>
                    <span className="font-medium">{p.name}</span>
                    <span className="text-[11px] text-muted-foreground">{p.description}</span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}
        {!found.length && <p className="py-4 text-center text-sm text-muted-foreground">No service matches. Start a blank connection instead.</p>}
      </div>
    </div>
  )
}

/** shown above the form once a preset is picked: what to paste, where to get it, the allowed hosts, the note */
export function PresetNote({ preset, hosts, onChange }: { preset: ConnectorPreset; hosts?: string; onChange(): void }) {
  return (
    <div className="grid gap-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs" data-testid="preset-note">
      <div className="flex items-center gap-2">
        <Info className="size-4 text-primary" />
        <span className="flex-1 text-sm font-medium">{preset.name}</span>
        <Button type="button" variant="ghost" size="xs" onClick={onChange} data-testid="preset-change">Change service</Button>
      </div>
      <p>Paste only your own <strong>{preset.secret.label}</strong>. Every other field is filled in, and you can change any of them.</p>
      {hosts !== undefined && <p>Allowed hosts: <code className="font-mono" data-testid="preset-hosts">{hosts || 'the host of the base address'}</code></p>}
      {preset.note && <p className="text-muted-foreground">{placeOf(preset.note)}</p>}
      <div className="flex flex-wrap gap-3">
        <a href={preset.keyUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline" data-testid="preset-key-link"><ExternalLink className="size-3" /> Get your key</a>
        <a href={preset.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"><ExternalLink className="size-3" /> API docs</a>
      </div>
    </div>
  )
}
