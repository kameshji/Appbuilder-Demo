/**
 * The small drawing on a task's board card: one per kind of task (taskKind.ts), in the theme's colours. Line drawings on
 * a soft panel, 64 by 44, drawn here so they need no files and follow light and dark.
 */
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TASK_KIND_LABEL, type TaskKind } from './taskKind'

const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const soft = { fill: 'currentColor', fillOpacity: 0.14, stroke: 'none' } as const

const DRAWINGS: Record<TaskKind, ReactNode> = {
  // a bill with a rupee sign, and two coins
  money: <>
    <path d="M14 8h22v28l-3.7-2.4-3.6 2.4-3.7-2.4-3.6 2.4-3.7-2.4L14 36z" {...soft} />
    <path d="M14 8h22v28l-3.7-2.4-3.6 2.4-3.7-2.4-3.6 2.4-3.7-2.4L14 36z" {...line} />
    <path d="M20 14h10M20 18h10M27 14c0 5-4 5-7 5l7 7" {...line} />
    <ellipse cx="46" cy="32" rx="7" ry="3" {...soft} /><ellipse cx="46" cy="32" rx="7" ry="3" {...line} />
    <path d="M39 32v-4M53 32v-4" {...line} /><ellipse cx="46" cy="28" rx="7" ry="3" {...line} />
  </>,
  // a phone with sound waves
  call: <>
    <rect x="22" y="6" width="18" height="32" rx="4" {...soft} />
    <rect x="22" y="6" width="18" height="32" rx="4" {...line} />
    <path d="M29 10h4M31 33.5v.1" {...line} />
    <path d="M45 15a9 9 0 0 1 0 14M49 11a15 15 0 0 1 0 22M17 15a9 9 0 0 0 0 14" {...line} />
  </>,
  // two people at a table
  meeting: <>
    <circle cx="20" cy="13" r="5" {...soft} /><circle cx="20" cy="13" r="5" {...line} />
    <circle cx="44" cy="13" r="5" {...soft} /><circle cx="44" cy="13" r="5" {...line} />
    <path d="M11 30c0-6 4-9 9-9s9 3 9 9M35 30c0-6 4-9 9-9s9 3 9 9" {...line} />
    <path d="M8 31h48" {...line} /><path d="M14 31v7M50 31v7" {...line} />
  </>,
  // a page and a pen
  write: <>
    <path d="M12 6h20l8 8v24H12z" {...soft} />
    <path d="M12 6h20l8 8v24H12zM32 6v8h8" {...line} />
    <path d="M17 19h16M17 24h16M17 29h9" {...line} />
    <path d="M44 34l10-14 3 2-10 14-4 1z" {...soft} /><path d="M44 34l10-14 3 2-10 14-4 1z" {...line} />
  </>,
  // a delivery van with speed lines
  delivery: <>
    <path d="M16 12h22v20H16zM38 18h8l6 7v7H38z" {...soft} />
    <path d="M16 12h22v20H16zM38 18h8l6 7v7H38z" {...line} />
    <circle cx="23" cy="34" r="3.5" {...line} /><circle cx="45" cy="34" r="3.5" {...line} />
    <path d="M5 16h7M3 21h9M6 26h6" {...line} />
  </>,
  // a shopping bag with a box
  buy: <>
    <path d="M14 15h24l-2 23H16z" {...soft} />
    <path d="M14 15h24l-2 23H16z" {...line} />
    <path d="M20 19v-5a6 6 0 0 1 12 0v5" {...line} />
    <rect x="40" y="24" width="14" height="14" rx="1.5" {...soft} /><rect x="40" y="24" width="14" height="14" rx="1.5" {...line} />
    <path d="M40 29h14M47 24v5" {...line} />
  </>,
  // a wrench over a gear
  repair: <>
    <circle cx="38" cy="24" r="10" {...soft} />
    <path d="M38 12v3M38 33v3M26 24h3M47 24h3M29.5 15.5l2.1 2.1M44.4 30.4l2.1 2.1M29.5 32.5l2.1-2.1M44.4 17.6l2.1-2.1" {...line} />
    <circle cx="38" cy="24" r="7" {...line} /><circle cx="38" cy="24" r="2.5" {...line} />
    <path d="M10 36l13-13M22 13a6 6 0 0 0 7.5 7.5L26 17z" {...line} />
    <path d="M10 36l-2-2 13-13" {...line} />
  </>,
  // a checklist
  general: <>
    <rect x="14" y="6" width="28" height="32" rx="3" {...soft} />
    <rect x="14" y="6" width="28" height="32" rx="3" {...line} />
    <path d="M19 14l2 2 4-4M19 23l2 2 4-4" {...line} />
    <path d="M28 14h9M28 23h9M28 31h9" {...line} /><rect x="19" y="29" width="5" height="5" rx="1" {...line} />
  </>,
}

/** the drawing for a kind of task, with its name for screen readers */
export function TaskPicture({ kind, className }: { kind: TaskKind; className?: string }) {
  return (
    <svg viewBox="0 0 64 44" role="img" aria-label={TASK_KIND_LABEL[kind]} data-testid="task-picture" data-kind={kind}
      className={cn('h-11 w-16 shrink-0 rounded-md bg-primary/5 text-primary', className)}>
      {DRAWINGS[kind]}
    </svg>
  )
}
