/**
 * The left column of Mail: "All inboxes" and the other views across every mailbox on top, then each mailbox with its
 * folders as its server lists them (Inbox, Sent, Drafts, Archive, Spam, Trash, then its own; server/core/mail
 * listFolders). Choosing a folder shows that folder of that mailbox.
 */
import { useState } from 'react'
import { Archive, ChevronRight, FileText, Folder as FolderIcon, Inbox, Layers, RefreshCw, Send, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Folder, FolderKind, MailAccount, Place, View } from './api'
import { accountPaint } from './look'

export type FolderState = Folder[] | { loading: true } | { error: string }

const ICON: Record<FolderKind, LucideIcon> = { inbox: Inbox, sent: Send, drafts: FileText, archive: Archive, junk: ShieldAlert, trash: Trash2, other: FolderIcon }
const VIEWS: { view: View; label: string; icon: LucideIcon; title?: string }[] = [
  { view: 'inbox', label: 'All inboxes', icon: Inbox },
  { view: 'important', label: 'Important', icon: Layers, title: 'Conversations with an important category, in every mailbox' },
  { view: 'starred', label: 'Starred', icon: Star },
  { view: 'sent', label: 'All sent', icon: Send },
]
/** before a mailbox's folder list has come: the three folders every sync reads */
const FALLBACK: Folder[] = [
  { path: 'INBOX', name: 'Inbox', kind: 'inbox', depth: 0, key: 'inbox', unread: null, total: null },
  { path: '', name: 'Sent', kind: 'sent', depth: 0, key: 'sent', unread: null, total: null },
  { path: '', name: 'Spam', kind: 'junk', depth: 0, key: 'junk', unread: null, total: null },
]

export const samePlace = (a: Place, b: Place): boolean =>
  a.kind === 'view' ? b.kind === 'view' && a.view === b.view : b.kind === 'folder' && a.accountId === b.accountId && a.key === b.key

function Row({ active, icon: Icon, label, count, depth = 0, title, onClick, testId, dot }: {
  active: boolean; icon: LucideIcon; label: string; count?: number | null; depth?: number; title?: string; onClick(): void; testId: string; dot?: string
}) {
  return (
    <button
      type="button" onClick={onClick} title={title ?? label} aria-current={active ? 'page' : undefined} data-testid={testId} data-active={active ? '1' : '0'}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
        active ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
      )}
      style={depth ? { paddingLeft: `${0.625 + depth * 0.875}rem` } : undefined}
    >
      {dot ? <span className={cn('size-2 shrink-0 rounded-full', dot)} aria-hidden /> : <Icon className={cn('size-4 shrink-0', active && 'text-primary')} aria-hidden />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && count > 0 && <span className={cn('shrink-0 text-xs tabular-nums', active ? 'text-foreground' : 'text-muted-foreground')} aria-label={`${count} unread`}>{count > 999 ? '999+' : count}</span>}
    </button>
  )
}

export function FolderPane({ accounts, folders, place, totalUnread, onPlace, onReload }: {
  accounts: MailAccount[]; folders: Record<string, FolderState>; place: Place; totalUnread: number
  onPlace(p: Place): void; onReload(accountId: string): void
}) {
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const toggle = (id: string) => setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  return (
    <nav aria-label="Mail folders" className="flex min-h-0 flex-col gap-4 overflow-y-auto p-2" data-testid="mail-folders">
      <div className="grid gap-0.5">
        {VIEWS.map((v) => (
          <Row
            key={v.view} active={samePlace(place, { kind: 'view', view: v.view })} icon={v.icon} label={v.label} title={v.title}
            count={v.view === 'inbox' ? totalUnread : null} onClick={() => onPlace({ kind: 'view', view: v.view })} testId={`mail-view-${v.view}`}
          />
        ))}
      </div>
      {accounts.map((a) => {
        const st = folders[a.id]
        const list = Array.isArray(st) ? st : FALLBACK
        const open = !closed.has(a.id)
        const tint = accountPaint(accounts, a.id)
        return (
          <div key={a.id} className="grid gap-0.5" data-testid="mail-folder-account" data-account={a.id}>
            <div className="flex items-center gap-1 pr-1">
              <button
                type="button" onClick={() => toggle(a.id)} aria-expanded={open} aria-controls={`mail-folders-${a.id}`}
                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1.5 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title={a.email}
              >
                <ChevronRight className={cn('size-3.5 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
                <span className={cn('size-2 shrink-0 rounded-full', tint.dot)} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{a.label}</span>
              </button>
              {'error' in (st ?? {}) && (
                <button type="button" onClick={() => onReload(a.id)} className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Read the folders of ${a.label} again`} title={(st as { error: string }).error}>
                  <RefreshCw className="size-3.5" />
                </button>
              )}
            </div>
            {open && (
              <div id={`mail-folders-${a.id}`} className="grid gap-0.5">
                {list.map((f) => (
                  <Row
                    key={f.key} icon={ICON[f.kind]} label={f.name} depth={f.depth}
                    // the Inbox's count from this device (it changes as mail is read here); the others from the server
                    count={f.kind === 'inbox' ? a.unread : f.kind === 'other' || f.kind === 'archive' ? f.unread : null}
                    active={samePlace(place, { kind: 'folder', accountId: a.id, key: f.key, path: f.path, name: f.name, folderKind: f.kind })}
                    onClick={() => onPlace({ kind: 'folder', accountId: a.id, key: f.key, path: f.path, name: f.name, folderKind: f.kind })}
                    testId="mail-folder" title={f.path || f.name}
                  />
                ))}
                {'loading' in (st ?? {}) && <p className="px-2.5 py-1 text-[11px] text-muted-foreground" role="status">Reading folders...</p>}
              </div>
            )}
          </div>
        )
      })}
    </nav>
  )
}
