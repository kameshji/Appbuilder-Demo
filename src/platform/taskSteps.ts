/**
 * A task's steps: checklist lines in its description, "- [ ] call the printer" (open) and "- [x] buy paper" (done).
 * Shared by the server (POST /collab/tasks/:id/done refuses a task with open steps), the Tasks page (ticks them) and,
 * written again in Java, the phone's Today widget (Widgets.openSteps): a task with open steps opens in the app.
 */
export type TaskStep = { text: string; done: boolean }

const STEP = /^\s*(?:[-*•]\s*)?\[( |x|X)\]\s?(.*)$/

/** the description as plain lines: rich text (HTML) loses its tags, a paragraph or list item ends a line */
export function descriptionLines(text: string | null | undefined): string[] {
  if (!text) return []
  const plain = /<[a-z][\s\S]*>/i.test(text)
    ? text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|div|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    : text
  return plain.replace(/\r\n?/g, '\n').split('\n')
}

export function stepsOf(text: string | null | undefined): TaskStep[] {
  const out: TaskStep[] = []
  for (const l of descriptionLines(text)) {
    const m = STEP.exec(l)
    if (m) out.push({ text: m[2].trim(), done: m[1] !== ' ' })
  }
  return out
}

export const openSteps = (text: string | null | undefined): number => stepsOf(text).filter((s) => !s.done).length

/** the plain description with step `index` (counting steps only) ticked or unticked */
export function toggleStep(text: string, index: number): string {
  let n = -1
  return descriptionLines(text).map((l) => {
    const m = STEP.exec(l)
    if (!m || ++n !== index) return l
    return l.replace(/\[( |x|X)\]/, m[1] === ' ' ? '[x]' : '[ ]')
  }).join('\n')
}

/** the plain description with a new open step at the end */
export function addStep(text: string, step: string): string {
  const s = step.trim()
  if (!s) return text
  const body = descriptionLines(text).join('\n').replace(/\s+$/, '')
  return (body ? body + '\n' : '') + '- [ ] ' + s
}
