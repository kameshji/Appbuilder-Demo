/**
 * The assistant's turn while it is still coming in (stream.ts): what it does now as the thinking status, its thinking
 * folded, the steps done so far as chips, and the answer growing word by word. The saved chat replaces all of it.
 */
import { Search } from 'lucide-react'
import { Answer } from '../ChatElements'
import { AssistantMark, Chip, StatusLine, ThinkingBlock } from './ui'
import { stepWords } from './steps'
import { useLive } from './stream'
import { decodeAnswer, looksJsonAnswer } from '@/platform/assistant-answer'

export function LiveTurn({ className }: { className?: string }) {
  const l = useLive()
  const steps = l.entries.filter((e) => e.kind === 'tool' && e.title)
  const words = l.entries.filter((e) => e.kind === 'assistant' && e.text)
  // a JSON answer shows once its first block can be read; until then the status stays
  const ready = !!l.text && (!looksJsonAnswer(l.text) || (decodeAnswer(l.text, { partial: true })?.blocks.length ?? 0) > 0)
  return (
    <div className={className} data-testid="assistant-busy">
      <div className="space-y-2">
        {words.map((e, i) => (
          <div key={`w${i}`} className="flex max-w-[min(100%,44rem)] gap-3"><AssistantMark className="mt-0.5" /><div className="min-w-0 flex-1"><Answer text={e.text!} /></div></div>
        ))}
        {steps.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="assistant-live-steps">
            {steps.map((e, i) => <Chip key={i} icon={Search}>{e.class === 'write' ? e.title : stepWords(e.title!)}</Chip>)}
          </div>
        )}
        {ready ? (
          <div className="flex max-w-[min(100%,44rem)] gap-3" data-testid="assistant-live-answer">
            <AssistantMark live className="mt-0.5" />
            <div className="min-w-0 flex-1 space-y-1.5">
              {l.thinking && <ThinkingBlock text={l.thinking} />}
              <Answer text={l.text} partial />
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <StatusLine text={l.status || 'Thinking'} />
            {l.thinking && <div className="pl-10"><ThinkingBlock live status={l.status} text={l.thinking} /></div>}
          </div>
        )}
      </div>
    </div>
  )
}
