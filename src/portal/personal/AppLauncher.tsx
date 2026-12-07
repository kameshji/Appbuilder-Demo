/**
 * The app launcher beside the theme button: a waffle of coloured dots that, on hover (or keyboard focus), slides out the three
 * shortcuts used most and most recently (launcher.ts); a click opens all the shortcuts as a grid.
 */
import { useEffect, useRef, useState } from 'react'
import { go } from '@/router'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { LAUNCH_APPS, onAppUse, readUses, topApps, type LaunchApp } from './launcher'
import { appColor, appTint } from './appColors'

/** the dots of the waffle, each an app's colour; the middle one is Today */
const DOTS = ['assistant', 'mail', 'tasks', 'notes', 'home', 'whiteboards', 'browser', 'clipboard', 'apps'] as const
/**
 * A waffle of nine coloured dots. While the grid is open the dots on the sides fade, leaving the corners and the
 * middle: a cross.
 */
function WaffleMark({ open }: { open: boolean }) {
  return (
    <span className="grid size-4 grid-cols-3 gap-[2px] transition-transform duration-300 ease-fluid group-hover/launch:scale-110 motion-reduce:transition-none" aria-hidden>
      {DOTS.map((k, i) => (
        <span
          key={k}
          className={cn('size-1 rounded-[1.5px] transition-all duration-300 ease-fluid motion-reduce:transition-none', open && i % 2 === 1 && 'scale-0 opacity-0')}
          style={{ background: appColor(k) }}
        />
      ))}
    </span>
  )
}

export function AppLauncher() {
  const [top, setTop] = useState<LaunchApp[]>(() => topApps(readUses(), Date.now()))
  const [tray, setTray] = useState(false)
  const [grid, setGrid] = useState(false)
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => onAppUse(() => setTop(topApps(readUses(), Date.now()))), [])
  useEffect(() => () => { if (closing.current) clearTimeout(closing.current) }, [])

  const show = () => { if (closing.current) clearTimeout(closing.current); setTray(true) }
  // a short wait, so moving the pointer from the icon to the tray does not close it
  const hide = () => { if (closing.current) clearTimeout(closing.current); closing.current = setTimeout(() => setTray(false), 180) }
  const open = (a: LaunchApp) => { setTray(false); setGrid(false); go(a.route) }
  const trayOpen = tray && !grid

  return (
    <div
      className="group/launch relative hidden items-center md:flex"
      onMouseEnter={show} onMouseLeave={hide}
      onFocus={show} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hide() }}
      onKeyDown={(e) => { if (e.key === 'Escape') setTray(false) }}
      data-testid="app-launcher"
    >
      {/* the tray slides out to the left of the icon, over the header's empty middle */}
      <div
        role="group" aria-label="Recent apps" data-testid="app-launcher-tray" data-open={trayOpen ? 'true' : 'false'}
        className={cn(
          'absolute right-full top-1/2 mr-1 flex -translate-y-1/2 items-center gap-0.5 rounded-full border border-border bg-background p-0.5 shadow-sm transition-all duration-300 ease-fluid motion-reduce:transition-none',
          trayOpen ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-2 opacity-0',
        )}
        aria-hidden={!trayOpen}
      >
        {top.map((a, i) => (
          <button
            key={a.key} type="button" onClick={() => open(a)} tabIndex={trayOpen ? 0 : -1}
            aria-label={a.label} title={a.label} data-testid={`app-launcher-recent-${a.key}`}
            style={{ transitionDelay: trayOpen ? `${(top.length - 1 - i) * 45}ms` : '0ms' }}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-all duration-300 ease-fluid hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none',
              trayOpen ? 'scale-100 opacity-100' : 'scale-75 opacity-0',
            )}
          >
            <a.icon className="size-4" style={{ color: appColor(a.key) }} aria-hidden />
          </button>
        ))}
      </div>
      <Popover open={grid} onOpenChange={(o) => { setGrid(o); if (o) setTray(false) }}>
        <PopoverTrigger asChild>
          <button
            type="button" aria-label="All apps" title="All apps" aria-expanded={grid} data-testid="app-launcher-button"
            className={cn('inline-flex size-8 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40', grid && 'bg-muted text-foreground')}
          >
            <WaffleMark open={grid} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} className="pa-pop w-[17.5rem] rounded-xl p-2" aria-label="All apps" data-testid="app-launcher-grid">
          <div className="grid grid-cols-3 gap-1">
            {LAUNCH_APPS.map((a, i) => (
              <button
                key={a.key} type="button" onClick={() => open(a)} data-testid={`app-launcher-app-${a.key}`}
                style={{ animationDelay: `${30 + i * 25}ms` }}
                className="pa-pop flex flex-col items-center gap-1.5 rounded-lg px-1 py-3 text-xs text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <span className="grid size-10 place-items-center rounded-full" style={{ background: appTint(a.key), color: appColor(a.key) }}><a.icon className="size-[18px]" aria-hidden /></span>
                <span className="truncate">{a.label}</span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
