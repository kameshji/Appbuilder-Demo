/**
 * "Change with AI": the assistant's chat beside an open app. Whatever is asked here is about that app (the page sends
 * its id with each message), and a change the assistant makes shows in the app at once (src/runtime/appEvents.ts), with
 * its data, variables and screen kept. Asking for a new app here opens the new app in its place, so building goes on
 * in the same chat. The same chats as the Assistant page.
 */
import { useCallback, useEffect, useState } from 'react'
import { create } from 'zustand'
import { WandSparkles, X } from 'lucide-react'
import { usePlatform } from '@/platform'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { go } from '@/router'
import { errMsg } from '../kit'
import { ChatTab, loadAssistantOverview, type Overview } from './AssistantPage'

export const useAppChat = create<{ open: boolean }>(() => ({ open: false }))
export const setAppChatOpen = (open: boolean) => useAppChat.setState({ open })

/** the button that opens the pane (the tab strip; on a phone, the switcher row) */
export function AppChatButton({ className, compact }: { className?: string; compact?: boolean }) {
  const open = useAppChat((s) => s.open)
  return (
    <Button
      type="button" variant={open ? 'secondary' : 'ghost'} size="sm" aria-pressed={open}
      className={cn('h-7 shrink-0 gap-1.5 px-2.5 text-xs', className)}
      onClick={() => setAppChatOpen(!open)} data-testid="app-chat-toggle"
      aria-label={compact ? 'Change with AI' : undefined}
    >
      <WandSparkles className="size-3.5" />{!compact && ' Change with AI'}
    </Button>
  )
}

export function AppChatPane({ appId }: { appId: string }) {
  const app = usePlatform((s) => s.apps.find((a) => a.id === appId))
  const [ov, setOv] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const refresh = useCallback(() => loadAssistantOverview().then((o) => { setOv(o); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void refresh() }, [refresh])
  const openPage = () => go({ page: 'u', id: 'assistant' })
  return (
    <aside className="flex h-full min-h-0 flex-col border-l border-border bg-background" aria-label="Change with AI" data-testid="app-chat-pane">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <WandSparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-sm font-medium">Change with AI</div>
          <div className="truncate text-[11px] text-muted-foreground">{app ? `Changes go live in ${app.name}` : 'Changes go live in this app'}</div>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={() => setAppChatOpen(false)} aria-label="Close" data-testid="app-chat-close"><X className="size-4" /></Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-3">
        {error && !ov && <p className="text-sm text-destructive">{error}</p>}
        {!ov && !error && <p className="text-sm text-muted-foreground">Loading...</p>}
        {ov && !ov.settings.models.small.id && (
          <p className="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-sm" data-testid="app-chat-setup">
            No model is set yet. <button type="button" className="font-medium underline" onClick={openPage}>Choose one on the Assistant page</button>, under "Model and limits".
          </p>
        )}
        {ov && <ChatTab ov={ov} onUsed={() => void refresh()} compact app={appId} placeholder="Ask for a change: a colour, a text, a new field or button, a new screen" />}
      </div>
    </aside>
  )
}
