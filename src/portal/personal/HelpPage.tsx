/**
 * Help & feedback (PA Studio; #u-help): ask for help, or tell us what you think. The message goes through this
 * computer's own server to PA Studio's server (server/core/personal/contact.ts), which mails it to us. Only what the
 * person types is sent, with the program's version and edition.
 */
import { useState } from 'react'
import { LifeBuoy, MessageSquareHeart, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { usePlatform } from '@/platform'
import { idCall } from '../identityApi'
import { PageHeader, Screen, errMsg, usePageBar } from '../kit'

export type ContactKind = 'support' | 'feedback'
export const TOPICS: { value: string; label: string }[] = [
  { value: 'install', label: 'Installing or updating' },
  { value: 'licence', label: 'Licence or payment' },
  { value: 'phone', label: 'The phone app' },
  { value: 'data', label: 'My data or backups' },
  { value: 'other', label: 'Something else' },
]
export const MESSAGE_MAX = 4000

/** what stops the form from being sent; '' when it can go */
export function contactProblem(kind: ContactKind, message: string, email: string): string {
  if (!message.trim()) return kind === 'support' ? 'Tell us what happened.' : 'Write your feedback first.'
  if (message.length > MESSAGE_MAX) return `Please keep it under ${MESSAGE_MAX} characters.`
  if (kind === 'support' && !email.trim()) return 'Give your e-mail address, so we can answer.'
  if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'This e-mail address does not look right.'
  return ''
}

export function HelpPage() {
  const myEmail = usePlatform((s) => s.session?.user.email ?? '')
  const bar = usePageBar()
  const [kind, setKind] = useState<ContactKind>('support')
  const [topic, setTopic] = useState('other')
  const [rating, setRating] = useState(0)
  const [message, setMessage] = useState('')
  const [email, setEmail] = useState(myEmail)
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState('')
  const [sent, setSent] = useState('')

  const send = async () => {
    const p = contactProblem(kind, message, email)
    if (p) { setProblem(p); return }
    setSending(true)
    setProblem('')
    try {
      const r = await idCall<{ message: string }>('POST', '/personal/contact', { kind, message, email: email.trim(), topic, rating: rating || undefined })
      setSent(r.message)
      setMessage('')
      setRating(0)
    } catch (e) {
      setProblem(errMsg(e))
    } finally {
      setSending(false)
    }
  }
  const tab = (k: ContactKind, label: string, Icon: typeof LifeBuoy) => (
    <button type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setProblem(''); setSent('') }} data-testid={`help-tab-${k}`}
      className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${kind === k ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted'}`}>
      <Icon className="size-4" />{label}
    </button>
  )

  return (
    <div data-testid="help-page" className="max-w-2xl max-sm:h-full max-sm:max-w-none">
      {bar && <PageHeader title="Help & feedback" />}
      <Screen pad>
      <div className="mb-4">
        {!bar && <h1 className="text-xl font-semibold tracking-tight">Help &amp; feedback</h1>}
        <p className="text-sm text-muted-foreground">A real person reads every message and answers by e-mail. The guides are on <a className="underline" href="https://pastudio.pothipath.com/docs/" target="_blank" rel="noreferrer">pastudio.pothipath.com/docs</a>.</p>
      </div>
      <div role="tablist" className="mb-4 flex gap-2">
        {tab('support', 'Ask for help', LifeBuoy)}
        {tab('feedback', 'Send feedback', MessageSquareHeart)}
      </div>

      {sent ? (
        <section data-slot="panel" className="rounded-xl border border-border bg-card p-5" data-testid="help-sent">
          <p className="font-medium">{kind === 'support' ? 'We have your request' : 'Thank you'}</p>
          <p className="mt-1 text-sm text-muted-foreground">{sent}</p>
          <Button size="sm" variant="outline" className="mt-4" onClick={() => setSent('')}>Write another</Button>
        </section>
      ) : (
        <section data-slot="panel" className="space-y-4 rounded-xl border border-border bg-card p-5 max-sm:px-4" data-testid={`help-form-${kind}`}>
          {kind === 'support' ? (
            <label className="block text-sm">
              <span className="mb-1 block font-medium">About</span>
              <select value={topic} onChange={(e) => setTopic(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" data-testid="help-topic">
                {TOPICS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
          ) : (
            <div className="text-sm">
              <span className="mb-1 block font-medium">How do you like PA Studio? <span className="font-normal text-muted-foreground">(optional)</span></span>
              <div className="flex gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} onClick={() => setRating(rating === n ? 0 : n)} data-testid={`help-star-${n}`}>
                    <Star className={`size-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground'}`} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{kind === 'support' ? 'What happened?' : 'Your feedback'}</span>
            <Textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={7} maxLength={MESSAGE_MAX} data-testid="help-message"
              placeholder={kind === 'support' ? 'What did you do, what did you expect, and what happened instead?' : 'What do you like, what is missing, what gets in your way?'} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium">E-mail address{kind === 'feedback' && <span className="font-normal text-muted-foreground"> (optional, if you want an answer)</span>}</span>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} data-testid="help-email" />
          </label>
          <p className="text-xs text-muted-foreground">Sent to PA Studio: what you write here, your e-mail address, and this program's version and edition. Nothing from your tables, apps or files.</p>
          {problem && <p className="text-sm text-destructive" role="alert" data-testid="help-problem">{problem}</p>}
          <Button onClick={() => void send()} disabled={sending} data-testid="help-send">{sending ? 'Sending...' : kind === 'support' ? 'Send my request' : 'Send feedback'}</Button>
        </section>
      )}
      </Screen>
    </div>
  )
}
