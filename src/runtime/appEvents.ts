/**
 * "This app changed on the server" inside one page: the assistant's chat says it after it made or changed an app
 * (or undid that), and an open app takes the new definition at once (RunApp: replaceDefinition keeps its data,
 * variables and screen). A plain window event, so neither side imports the other.
 */
const EVENT = 'pa:app-changed'

export function announceAppChange(appId: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { appId } }))
}

export function onAppChange(fn: (appId: string) => void): () => void {
  const h = (e: Event) => {
    const id = (e as CustomEvent<{ appId?: unknown }>).detail?.appId
    if (typeof id === 'string') fn(id)
  }
  window.addEventListener(EVENT, h)
  return () => window.removeEventListener(EVENT, h)
}
