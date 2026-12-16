/**
 * The gear at the foot of the chats card opens this: how the chat looks (look.ts), with every part of a conversation
 * shown right beside it on sample words, so the person sees a change at once without sending a message. Nothing here
 * talks to the assistant; every button in the preview is inert.
 */
import { useState } from 'react'
import { Check, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { Answer, ApprovalCard, AskCard, Receipt } from '../ChatElements'
import { ACCENTS, DEFAULT_LOOK, setLook, useChatLook, type Accent, type ChatLook } from './look'
import { AssistantMark, Chip, Pill, StatusLine, ThinkingBlock } from './ui'
import { NoticeChip, StepsLine } from './steps'
import { ApprovalDeck } from './Deck'

export function ChatLookButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="ghost" size="icon-sm" className={className} aria-label="Chat look" title="Chat look" onClick={() => setOpen(true)} data-testid="assistant-look-open"><Settings2 /></Button>
      {open && <ChatLookDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange(v: T): void }) {
  return (
    <div className="grid gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div role="radiogroup" aria-label={label} className="inline-flex w-fit rounded-full border border-border bg-muted/50 p-0.5">
        {options.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={cn('rounded-full px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40', value === v ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            data-testid="assistant-look-option" data-value={v}>{l}</button>
        ))}
      </div>
    </div>
  )
}

export function ChatLookDialog({ onClose }: { onClose(): void }) {
  const look = useChatLook()
  const [deck, setDeck] = useState(false)
  const set = (c: Partial<ChatLook>) => setLook(c)
  const noop = () => {}
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="grid max-h-[90vh] w-[min(64rem,calc(100vw-2rem))] max-w-none grid-rows-[auto_1fr] gap-0 overflow-hidden rounded-[24px] p-0 sm:max-w-none" data-testid="assistant-look">
        <div className="border-b border-border px-6 py-4">
          <DialogTitle>Chat look</DialogTitle>
          <DialogDescription>How your conversations look. Changes show at once, here and in every chat.</DialogDescription>
        </div>
        <div className="grid min-h-0 md:grid-cols-[17rem_1fr]">
          {/* the settings */}
          <div className="space-y-5 overflow-y-auto border-border p-6 max-md:border-b md:border-r">
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-muted-foreground">Colour</p>
              <div role="radiogroup" aria-label="Colour" className="flex flex-wrap gap-2">
                {(Object.keys(ACCENTS) as Accent[]).map((a) => (
                  <button key={a} type="button" role="radio" aria-checked={look.accent === a} aria-label={ACCENTS[a].label} title={ACCENTS[a].label} onClick={() => set({ accent: a })}
                    className={cn('grid size-9 place-items-center rounded-full outline-none ring-offset-2 ring-offset-background transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring', look.accent === a && 'ring-2 ring-foreground/70')}
                    style={{ background: `oklch(0.58 0.19 ${ACCENTS[a].hue})` }} data-testid="assistant-look-accent" data-value={a}>
                    {look.accent === a && <Check className="size-4 text-white" aria-hidden />}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between gap-3">
              <span className="grid gap-0.5"><span className="text-sm font-medium">Show thinking open</span><span className="text-xs text-muted-foreground">Otherwise it stays folded until you open it.</span></span>
              <Switch checked={look.thinkingOpen} onCheckedChange={(v) => set({ thinkingOpen: v })} data-testid="assistant-look-thinking" />
            </label>
            <Segmented label="Spacing" value={look.density} options={[['comfortable', 'Roomy'], ['compact', 'Compact']]} onChange={(v) => set({ density: v })} />
            <Segmented label="Background colours" value={look.orbs} options={[['calm', 'Calm'], ['normal', 'Normal'], ['vivid', 'Vivid']]} onChange={(v) => set({ orbs: v })} />
            <Button variant="outline" size="sm" onClick={() => setLook(DEFAULT_LOOK)} data-testid="assistant-look-reset">Back to the usual look</Button>
          </div>
          {/* every part of a chat, on sample words */}
          <div className="min-h-0 space-y-5 overflow-y-auto bg-muted/20 p-6" data-testid="assistant-look-preview">
            <Sample title="Your message">
              <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md border border-border/70 bg-card/85 px-4 py-2.5 text-sm backdrop-blur">Add a task to call Mehta ji about the sofa order tomorrow</div>
            </Sample>
            <Sample title="While the assistant works">
              <StatusLine text="Reading your tasks" />
              <div className="pl-10"><ThinkingBlock live status="Checking tomorrow's tasks" text={'The person wants a task for tomorrow.\nLet me check there is no such task already.'} /></div>
            </Sample>
            <Sample title="Steps it took">
              <StepsLine steps={[{ title: 'List tasks', args: '{"due":"tomorrow"}', view: { type: 'table', title: 'Tasks', columns: ['Subject'], rows: [['Order cloth'], ['Pay rent']], more: false } }, { title: 'Find contacts', args: '{"name":"Mehta"}' }]} />
            </Sample>
            <Sample title="An answer">
              <div className="flex max-w-[44rem] gap-3">
                <AssistantMark className="mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <ThinkingBlock text={'Two tasks are due tomorrow. Mehta is in contacts.'} />
                  <Answer text={'{"ui": "rich", "blocks": [{"type": "stats", "items": [{"label": "Owed to you", "value": "₹14,750", "note": "4 customers"}, {"label": "Sales this month", "value": "₹45,000", "change": "+12%", "good": true}, {"label": "Costs", "value": "₹9,200", "change": "+18%", "good": false}]}, {"type": "paragraph", "text": "You have **2 tasks** tomorrow, and three customers still owe you money."}, {"type": "table", "columns": ["Customer", "Owes", "Since"], "rows": [["Sharma", "₹8,000", "28 Nov"], ["Mehta ji", "₹4,500", "2 Dec"], ["Gupta", "₹1,500", "5 Dec"], ["Rao", "₹750", "9 Dec"]], "show": 3, "caption": "Who owes you"}, {"type": "callout", "tone": "warning", "text": "**Sharma** is more than two weeks late."}, {"type": "heading", "text": "Next steps"}, {"type": "checklist", "items": [{"text": "Order cloth", "done": true}, {"text": "Call Mehta ji about the sofa order", "done": false}]}, {"type": "facts", "items": [{"label": "Phone", "value": "98xxxxxx01"}, {"label": "City", "value": "Jaipur"}]}, {"type": "actions", "items": [{"label": "Remind Sharma", "say": "Send Sharma a payment reminder for ₹8,000"}, {"label": "Bill Mehta ji", "say": "Make a bill for Mehta ji"}]}]}'} />
                </div>
              </div>
            </Sample>
            <Sample title="A change to approve">
              <ApprovalCard p={{ callId: 'look-1', name: 'create_task', title: 'Add a task', args: JSON.stringify({ subject: 'Call Mehta ji about the sofa order', due: '2026-12-16', priority: 'High' }), more: 0, preview: 'Call Mehta ji about the sofa order' }} busy={false} onApprove={noop} onCancel={noop} noFocus />
            </Sample>
            <Sample title="Several changes at once">
              <Pill kind="soft" onClick={() => setDeck(true)} data-testid="assistant-look-deck">Open the deck of 3 changes</Pill>
            </Sample>
            <Sample title="Done">
              <div className="flex flex-wrap gap-2">
                <Receipt title="Task: Call Mehta ji" link={{ href: '#u-tasks', title: 'Tasks' }} undo="can" onUndo={noop} />
                <Receipt title="Note: Sofa sizes" undo="done" />
              </div>
            </Sample>
            <Sample title="Notices">
              <div className="flex flex-wrap gap-2">
                <NoticeChip text="Switched to a larger model for this answer." />
                <NoticeChip text="Stopped: the daily limit of the AI is reached." />
                <Chip tone="danger">Not done: Send the bill · no phone number</Chip>
              </div>
            </Sample>
            <Sample title="A question for you">
              <AskCard element={{ kind: 'choice', question: 'Which Mehta do you mean?', options: ['Ramesh Mehta', 'Sunita Mehta'], multiple: false, other: true }} answer={null} live noFocus busy={false} onAnswer={noop} onSkip={noop} />
              <AskCard element={{ kind: 'choice', question: 'How should I remind Sharma?', options: ['WhatsApp', 'SMS', 'A call on my list'], details: ['A friendly message with the amount and your UPI', 'The same words, for a phone without WhatsApp', 'A task for you to call him today'], multiple: false, other: true }} answer={null} live noFocus busy={false} onAnswer={noop} onSkip={noop} />
              <AskCard element={{ kind: 'form', question: 'A few details for the new offer', fields: [
                { name: 'discount', label: 'Discount', type: 'slider', min: 0, max: 30, step: 5, unit: '%' },
                { name: 'days', label: 'On which days', type: 'multi', options: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
                { name: 'who', label: 'For', type: 'radio', options: ['Everyone', 'Regulars only'] },
                { name: 'tell', label: 'Tell customers on WhatsApp', type: 'yesno' },
                { name: 'note', label: 'Anything else', type: 'longtext', optional: true, placeholder: 'Not on festival days' },
              ] }} answer={null} live noFocus busy={false} onAnswer={noop} onSkip={noop} />
            </Sample>
          </div>
        </div>
        {deck && (
          <ApprovalDeck call={{ callId: 'look-deck', name: 'create_task', title: 'Add a task', args: JSON.stringify({ subject: 'Order cloth from Surat', due: '2026-12-16' }), preview: 'Order cloth from Surat', more: 2, same: [{ id: 'b', preview: 'Pay the shop rent' }, { id: 'c', preview: 'Call Mehta ji' }] }}
            inline busy={false} onDecide={() => setDeck(false)} onApproveAll={() => setDeck(false)} onLater={() => setDeck(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Sample({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <div className="space-y-2">{children}</div>
    </section>
  )
}
