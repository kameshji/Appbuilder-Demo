import { useState } from 'react'
import { Database, FileUp, LayoutGrid, LayoutTemplate, Plus } from 'lucide-react'
import { usePlatform, type AppMeta } from '@/platform'
import { go } from '@/router'
import { Button } from '@/components/ui/button'
import { Empty, Screen, fmtRelative } from './kit'
import { cn } from '@/lib/utils'
import { AppMenu } from './AppMenu'
import { RunChoice } from './UserMode'
import { ImportDialog, NewAppDialog, StartWithDataDialog } from './dialogs'
import { matches, useSearch } from './Shell'
import { PinnedTiles } from './dashboards/PinnedTiles'
import { TodayHome } from './personal/TodayHome'

function greeting(): string {
  const h = new Date().getHours()
  return h < 5 ? 'Working late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

export function StartCard({ icon: Icon, title, text, onClick, testId, accent, row, color }: { icon: typeof Plus; title: string; text: string; onClick(): void; testId: string; accent: string; /** PA Studio below 640 px: a full-width row */ row?: boolean; /** PA Studio: the colour of where it leads (personal/appColors.ts) */ color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      className={cn('flex items-start gap-3.5 rounded-xl border border-border bg-card p-4 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50', row && 'max-sm:rounded-none max-sm:border-0 max-sm:focus-visible:ring-inset')}
    >
      <Icon className={`mt-0.5 size-5 shrink-0 ${color ? '' : accent}`} style={color ? { color } : undefined} />
      <div>
        <div className="text-sm font-semibold">{title}</div>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{text}</p>
      </div>
    </button>
  )
}

export function AppCard({ app, row }: { app: AppMeta; /** PA Studio below 640 px: edge to edge, hairlines top and bottom */ row?: boolean }) {
  const ratio = Math.max(1, app.width) / Math.max(1, app.height)
  return (
    <div
      data-testid={`app-card-${app.id}`}
      className={cn('group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-foreground/20', row && 'max-sm:-mt-px max-sm:rounded-none max-sm:border-x-0 max-sm:first:mt-0')}
    >
      <button
        type="button"
        onClick={() => go({ page: 'studio', id: app.id })}
        aria-label={`Edit ${app.name}`}
        className="relative grid h-32 place-items-center bg-muted outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <div className="flex h-[72px] items-start gap-1 rounded-md border border-border bg-background p-1.5" style={{ aspectRatio: String(ratio) }} aria-hidden>
          <div className="h-full w-1/4 rounded-sm bg-muted-foreground/15" />
          <div className="flex h-full flex-1 flex-col gap-1">
            <div className="h-1.5 w-2/3 rounded-sm bg-muted-foreground/30" />
            <div className="h-full rounded-sm bg-muted" />
          </div>
        </div>
      </button>
      <div className="flex items-start gap-1 p-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{app.name}</div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {app.width} x {app.height} · {fmtRelative(app.modifiedOn)}
          </div>
        </div>
        <AppMenu app={app} className="-mr-1 -mt-0.5" />
      </div>
      <div className="flex gap-1.5 border-t border-border px-3 py-2">
        <Button size="xs" onClick={() => go({ page: 'studio', id: app.id })}>Edit</Button>
        <RunChoice app={app} variant="outline" />
      </div>
    </div>
  )
}

/** PA Studio: Home is "Today" (personal/TodayHome.tsx); the suite keeps its builder home */
export function Home() {
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  return personal ? <TodayHome /> : <SuiteHome />
}

function SuiteHome() {
  const apps = usePlatform((s) => s.apps)
  // the person's own tables (as the Tables page lists them first, and as the Free edition's limit counts them); the
  // built-in system tables are not counted here
  const tables = usePlatform((s) => s.tables).filter((t) => !t.system)
  const users = usePlatform((s) => s.users)
  const currentUserId = usePlatform((s) => s.currentUserId)
  const q = useSearch()
  const [dlg, setDlg] = useState<'blank' | 'data' | 'import' | null>(null)
  const close = (o: boolean) => { if (!o) setDlg(null) }
  const me = users.find((u) => u.id === currentUserId)
  // PA Studio below 640 px: full screen, start rows and recent apps edge to edge with hairlines
  const full = usePlatform((s) => s.product?.kind === 'personal')
  const recent = [...apps].filter((a) => matches(q, a.name, a.description)).sort((a, b) => b.modifiedOn.localeCompare(a.modifiedOn)).slice(0, 8)

  return (
    <div data-testid="page-home" className={cn(full && 'max-sm:h-full')}>
      <Screen pad>
      <div className="mb-8 max-sm:mb-5">
        <h1 className="text-2xl font-semibold leading-tight tracking-tight">{greeting()}{me ? `, ${me.name.split(' ')[0]}` : ''}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {apps.length} {apps.length === 1 ? 'app' : 'apps'} · {tables.length} {tables.length === 1 ? 'table' : 'tables'}. What would you like to build today?
        </p>
      </div>

      <section aria-label="Start building" className={cn('grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4', full && 'max-sm:-mx-4 max-sm:gap-0 max-sm:divide-y max-sm:divide-border max-sm:border-y max-sm:border-border max-sm:bg-card')}>
        <StartCard row={full} testId="new-app-button" icon={LayoutTemplate} accent="text-muted-foreground" title="Blank app" text="Design an app from scratch for desktop, phone or tablet." onClick={() => setDlg('blank')} />
        <StartCard row={full} testId="start-with-data-button" icon={Database} accent="text-muted-foreground" title="Start with data" text="Pick or create a table and get a ready-made list and edit form." onClick={() => setDlg('data')} />
        <StartCard row={full} testId="import-package-button" icon={FileUp} accent="text-muted-foreground" title="Import package" text="Bring in an app package from a file or pasted YAML." onClick={() => setDlg('import')} />
      </section>

      {!q.trim() && <div className="mt-9"><PinnedTiles /></div>}

      <section aria-label="Recent apps" className="mt-9">
        <div className="mb-3 flex items-center">
          <h2 className="text-sm font-semibold">Recent apps</h2>
          {apps.length > 0 && (
            <Button variant="ghost" size="xs" className="ml-auto" onClick={() => go({ page: 'apps' })}>
              All apps
            </Button>
          )}
        </div>
        {apps.length === 0 ? (
          <Empty icon={LayoutGrid} title="No apps yet" description="Create your first app above. It is saved in your workspace and can be exported as a package at any time." action={<Button onClick={() => setDlg('blank')}><Plus /> New blank app</Button>} />
        ) : recent.length === 0 ? (
          <Empty icon={LayoutGrid} title="No matching apps" description={`Nothing matches "${q}".`} />
        ) : (
          <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4', full && 'max-sm:-mx-4 max-sm:gap-0')} data-testid="recent-apps">
            {recent.map((a) => <AppCard key={a.id} app={a} row={full} />)}
          </div>
        )}
      </section>

      <NewAppDialog open={dlg === 'blank'} onOpenChange={close} />
      <StartWithDataDialog open={dlg === 'data'} onOpenChange={close} />
      <ImportDialog open={dlg === 'import'} onOpenChange={close} kind="app" onDone={(r) => go({ page: 'studio', id: r.id })} />
      </Screen>
    </div>
  )
}
