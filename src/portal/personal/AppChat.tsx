/**
 * "Change with AI": the assistant's chat beside an open app, in the Build with AI layout (AiSplit.tsx: the chat on the
 * left, the app on the right). Whatever is asked here is about that app (the page sends it as the focus), and a change
 * the assistant makes shows in the app at once (src/runtime/appEvents.ts), with its data, variables and screen kept.
 * Asking for a new app here opens the new app in its place, so building goes on in the same chat. Open or closed is
 * the layout's own, shared with the other pages where something is built.
 */
import { AiChatPane, AiSplitButton, setAiOpen, useAiSplit } from './AiSplit'

export const useAppChat = useAiSplit
export const setAppChatOpen = setAiOpen

/** the button that opens the pane (the tab strip; on a phone, the switcher row) */
export function AppChatButton({ className, compact }: { className?: string; compact?: boolean }) {
  return <AiSplitButton label="Change with AI" className={className} compact={compact} />
}

export function AppChatPane({ appId }: { appId: string }) {
  return <AiChatPane focus={{ kind: 'app', id: appId }} />
}
