/**
 * The narration tile at the top left of a phone (in place of the menu button): PA Studio's own voice. One short,
 * colourful line with an emoji says what is going on or nudges a little ("Psst… something needs your OK",
 * "Say hi to someone today?"); the lines take turns. A tap opens the line's question in a popup with its choices.
 * compact: on a page with its own title only the emoji shows, in the same colours; a tap opens the same popup.
 * The lines and their choices: narrationLines.ts.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { platform } from '@/platform'
import { go } from '@/router'
import { useReducedMotion } from '@/platform/preferences'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useToast } from '../kit'
import { useMe } from '../Profile'
import { idCall } from '../identityApi'
import { runQuickAction } from '../quick/actions'
import { latestClips } from './clipboardApi'
import { openAssistantChat } from './business'
import { dueToday } from './TodayHome'
import { useCommunityUnread } from './PhoneNav'
import { LINE_MS, narrationLines, type NarrationAction, type NarrationFacts, type NarrationLine } from './narrationLines'

const LATER_KEY = 'pa-narration-later'
const laterSet = (): Set<string> => {
  try { return new Set(JSON.parse(sessionStorage.getItem(LATER_KEY) ?? '[]') as string[]) } catch { return new Set() }
}

/** what the lines are made of, read now and every minute (and when a copy was kept) */
function useFacts(): NarrationFacts {
  const { user } = useMe()
  const unread = useCommunityUnread((s) => s.n)
  const [f, setF] = useState<Omit<NarrationFacts, 'unread' | 'name' | 'hour'>>({ due: 0, late: 0, waiting: [], unsorted: 0 })
  const [hour, setHour] = useState(() => new Date().getHours())
  useEffect(() => {
    let live = true
    const read = async () => {
      const [tasks, chats, clips] = await Promise.allSettled([
        platform.collab?.myTasks ? platform.collab.myTasks() : Promise.resolve([]),
        idCall<{ chats: NarrationFacts['waiting'] }>('GET', '/assistant/chats'),
        latestClips(null),
      ])
      if (!live) return
      const due = tasks.status === 'fulfilled' ? dueToday(tasks.value, new Date(), 99) : []
      setF({
        due: due.length,
        late: due.filter((d) => d.overdue).length,
        waiting: chats.status === 'fulfilled' ? chats.value.chats : [],
        unsorted: clips.status === 'fulfilled' ? clips.value.unsorted : 0,
      })
      setHour(new Date().getHours())
    }
    void read()
    const t = setInterval(() => void read(), 60_000)
    const again = () => void read()
    window.addEventListener('pa-clipboard-changed', again)
    return () => { live = false; clearInterval(t); window.removeEventListener('pa-clipboard-changed', again) }
  }, [])
  const name = user?.name?.trim().split(/\s+/)[0]
  return { ...f, unread, hour, name }
}

export function Narration({ compact = false }: { compact?: boolean }) {
  const facts = useFacts()
  const reduced = useReducedMotion()
  const { fail } = useToast()
  const [later, setLater] = useState(laterSet)
  const lines = useMemo(() => narrationLines(facts, later), [facts, later])
  const [at, setAt] = useState(0)
  const [open, setOpen] = useState<NarrationLine | null>(null)
  // the lines take turns (not while the popup is open, and not with reduced motion)
  useEffect(() => {
    if (reduced || open || lines.length < 2) return
    const t = setInterval(() => setAt((i) => i + 1), LINE_MS)
    return () => clearInterval(t)
  }, [reduced, open, lines.length])
  const line = lines[at % lines.length]!

  const choose = useCallback((a: NarrationAction, l: NarrationLine) => {
    setOpen(null)
    if (a.kind === 'later') {
      const next = new Set(later).add(l.id)
      try { sessionStorage.setItem(LATER_KEY, JSON.stringify([...next])) } catch { /* kept for now */ }
      setLater(next)
      return
    }
    if (a.kind === 'chat') return openAssistantChat(a.id)
    if (a.kind === 'quick') return void runQuickAction(a.id, fail)
    go({ page: 'u', id: a.id })
  }, [later, fail])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(line)}
        aria-label={`${line.text} Open`}
        data-testid="narration"
        data-line={line.id}
        className={cn(
          'pa-narrate relative flex shrink-0 items-center overflow-hidden rounded-full text-white shadow-[0_6px_18px_-8px_oklch(0.55_0.22_320/0.9)] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:scale-[0.97] transition-transform',
          compact ? 'size-10 justify-center' : 'h-10 min-w-0 max-w-full flex-1 gap-2 pl-1 pr-2.5',
        )}
      >
        {/* the circle centres the emoji; the wave moves only the emoji inside it */}
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/90 text-[19px] leading-none" aria-hidden>
          <span key={`e-${line.id}-${at}`} className={cn('block leading-none', !reduced && 'pa-narrate-wave')}>{line.emoji}</span>
        </span>
        {!compact && (
          <>
            <span key={`t-${line.id}-${at}`} className={cn('min-w-0 flex-1 truncate text-left text-[13.5px] font-semibold tracking-tight [text-shadow:0_1px_2px_oklch(0.3_0.1_300/0.35)]', !reduced && 'pa-narrate-in')} data-testid="narration-text">{line.text}</span>
            <ArrowUpRight className="size-4 shrink-0 opacity-90" aria-hidden />
          </>
        )}
      </button>
      <Dialog open={!!open} onOpenChange={(v) => { if (!v) setOpen(null) }}>
        {open && (
          <DialogContent className="max-w-sm overflow-hidden p-0" data-testid="narration-dialog">
            <div className="pa-narrate flex items-center gap-3 px-5 py-4 text-white">
              <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/90 text-[26px] leading-none" aria-hidden>{open.emoji}</span>
              <span className="text-[15px] font-semibold leading-snug [text-shadow:0_1px_2px_oklch(0.3_0.1_300/0.35)]">{open.text}</span>
            </div>
            <div className="px-5 pb-5 pt-1">
              <DialogHeader className="text-left">
                <DialogTitle className="text-base font-medium leading-snug">{open.ask}</DialogTitle>
                <DialogDescription className="sr-only">Choose what to do next.</DialogDescription>
              </DialogHeader>
              <div className="mt-4 flex flex-col gap-2">
                {open.choices.map((c, i) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => choose(c.action, open)}
                    data-testid="narration-choice"
                    className={cn(
                      'flex h-11 items-center gap-2.5 rounded-xl px-3.5 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                      i === 0 && c.action.kind !== 'later' ? 'pa-narrate text-white shadow-sm' : c.action.kind === 'later' ? 'text-muted-foreground hover:bg-muted' : 'border border-border bg-card hover:bg-muted',
                    )}
                  >
                    <span className="text-[18px] leading-none" aria-hidden>{c.emoji}</span>
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}
