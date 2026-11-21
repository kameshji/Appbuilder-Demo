/**
 * The whiteboard page of Appbuilder Personal (package P3): Excalidraw (MIT) on one board, as a page of its own
 * (/whiteboard/?id=<board>) that the Whiteboards page of the portal opens in the same window and that leads back to
 * it. Built as a separate bundle (vite.whiteboard.config.ts) so the portal's bundle does not carry it. It is a page,
 * not a frame inside the portal: in a frame the drawing did not take mouse input in the product's test window.
 *
 * Everything stays on this device: the board is loaded from and saved to the local server, the fonts are served by it
 * (EXCALIDRAW_ASSET_PATH, set in index.html), and nothing is fetched from anywhere else. Excalidraw's collaboration, its library,
 * web embeds and Mermaid import are not part of the product (hidden in index.html).
 */
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createSaver, sceneToSave, type SaveState, type Saver, type SceneLike } from './save'

const API = '/api/v1'
/** the Whiteboards page of the portal */
const BACK = '/#u-whiteboards'
const HEADERS = { 'X-Appbuilder': '1' }

interface Board { id: string; name: string; version: number; scene: SceneLike }

async function call<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T | null; message: string }> {
  let res: Response
  try {
    res = await fetch(API + path, { method, credentials: 'same-origin', cache: 'no-store', headers: { ...HEADERS, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined })
  } catch {
    return { status: 0, data: null, message: 'The server on this device cannot be reached.' }
  }
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // not JSON
  }
  const message = (data as { error?: { message?: string } } | null)?.error?.message ?? (res.ok ? '' : `The server answered ${res.status}.`)
  return { status: res.status, data: res.ok ? (data as T) : null, message }
}

const STATE_TEXT: Record<SaveState, string> = { saved: 'Saved', dirty: 'Not saved yet', saving: 'Saving...', error: 'Not saved', conflict: 'Changed in another window' }

function Message({ title, text, action }: { title: string; text: string; action?: { label: string; run(): void } }) {
  return (
    <div data-testid="whiteboard-message" style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 24, textAlign: 'center', color: '#1f2933' }}>
      <div style={{ maxWidth: 440 }}>
        <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>{title}</h1>
        <p style={{ margin: 0, color: '#52606d' }}>{text}</p>
        {action && <button type="button" onClick={action.run} style={{ marginTop: 16, padding: '6px 14px', borderRadius: 6, border: '1px solid #cbd2d9', background: '#fff', cursor: 'pointer' }}>{action.label}</button>}
      </div>
    </div>
  )
}

type ExcalidrawModule = typeof import('@excalidraw/excalidraw')

function App() {
  const id = useMemo(() => new URLSearchParams(window.location.search).get('id') ?? '', [])
  const [board, setBoard] = useState<Board | null>(null)
  const [lib, setLib] = useState<ExcalidrawModule | null>(null)
  const [error, setError] = useState('')
  const [state, setState] = useState<SaveState>('saved')
  const [detail, setDetail] = useState('')
  const saver = useRef<Saver | null>(null)

  useEffect(() => {
    if (!id) { setError('No whiteboard was named.'); return }
    let off = false
    void (async () => {
      const [r, m] = await Promise.all([call<Board>('GET', `/whiteboards/${encodeURIComponent(id)}`), import('@excalidraw/excalidraw').then((x) => x, () => null), import('@excalidraw/excalidraw/index.css')])
      if (off) return
      if (!r.data) { setError(r.status === 404 ? 'This whiteboard no longer exists.' : r.message); return }
      if (!m) { setError('The drawing program could not be loaded.'); return }
      saver.current = createSaver({
        version: r.data.version, initial: r.data.scene,
        async put(scene, version) {
          const s = await call<{ version: number }>('PUT', `/whiteboards/${encodeURIComponent(id)}`, { version, scene })
          if (s.data) return { ok: true, version: s.data.version }
          return { ok: false, conflict: s.status === 409, message: s.message }
        },
        onState(s, message) { setState(s); setDetail(message ?? '') },
      })
      setLib(m)
      setBoard(r.data)
    })()
    return () => { off = true }
  }, [id])

  // leaving the page (another board, another page of the portal, closing the window): save what is waiting
  useEffect(() => {
    const flush = () => { void saver.current?.flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush) }
  }, [])

  if (error) return <Message title="Whiteboard" text={error} action={{ label: 'Back to whiteboards', run: () => window.location.assign(BACK) }} />
  if (!board || !lib) return <Message title="Whiteboard" text="Opening..." />
  const { Excalidraw, MainMenu } = lib
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }} data-testid="whiteboard-page" data-save-state={state} data-version={saver.current?.version() ?? board.version}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, height: 44, padding: '0 12px', borderBottom: '1px solid #e4e7eb', background: '#fff', flexShrink: 0 }}>
        <a
          href={BACK}
          data-testid="whiteboard-back"
          onClick={(e) => {
            // what is waiting is saved before the page is left
            e.preventDefault()
            void (saver.current?.flush() ?? Promise.resolve()).finally(() => { window.location.assign(BACK) })
          }}
          style={{ color: '#1f2933', textDecoration: 'none', fontWeight: 500, padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd2d9' }}
        >
          &larr; Whiteboards
        </a>
        <h1 data-testid="whiteboard-title" style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#1f2933' }}>{board.name}</h1>
        <span data-testid="whiteboard-save-state" title={detail || STATE_TEXT[state]} style={{ fontSize: 12, color: state === 'error' || state === 'conflict' ? '#b42318' : '#52606d' }}>{STATE_TEXT[state]}</span>
      </header>
      {state === 'conflict' && (
        <div role="alert" data-testid="whiteboard-conflict" style={{ padding: '8px 12px', background: '#fff3cd', borderBottom: '1px solid #e6c766', color: '#5c4400', display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>This whiteboard was changed in another window. Your changes since then are not saved.</span>
          <button type="button" onClick={() => window.location.reload()} style={{ padding: '4px 12px', borderRadius: 6, border: '1px solid #b8962e', background: '#fff', cursor: 'pointer' }}>Open that version</button>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <Excalidraw
          initialData={{ elements: board.scene.elements as never, appState: { ...board.scene.appState, collaborators: new Map() } as never, files: board.scene.files as never }}
          onChange={(elements, appState, files) => saver.current?.changed(sceneToSave(elements as never, appState as never, files as never))}
          UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true }, toggleTheme: true, changeViewBackgroundColor: true, clearCanvas: true, saveAsImage: true } }}
          isCollaborating={false}
          aiEnabled={false}
          validateEmbeddable={false}
        >
          <MainMenu>
            <MainMenu.DefaultItems.SaveAsImage />
            <MainMenu.DefaultItems.Export />
            <MainMenu.DefaultItems.SearchMenu />
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.Separator />
            <MainMenu.DefaultItems.ToggleTheme />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
          </MainMenu>
        </Excalidraw>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
