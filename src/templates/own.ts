/**
 * Own templates (docs/dev/templates.md "Own templates"): a person saves one of their assets as a template; the server
 * snapshots its definition (and the definitions of the tables it uses; never rows, never secrets). Shared by the server
 * (server/core/templates/own.ts) and the browser.
 */
import type { TemplateStatus } from './format.ts'

export const OWN_KINDS = ['app', 'table', 'flow', 'dashboard', 'printTemplate', 'whiteboard', 'note', 'connection'] as const
export type OwnTemplateKind = (typeof OWN_KINDS)[number]
export const OWN_KIND_LABEL: Record<OwnTemplateKind, string> = {
  app: 'App', table: 'Table', flow: 'Automation', dashboard: 'Dashboard', printTemplate: 'Print template', whiteboard: 'Whiteboard', note: 'Note', connection: 'Connection',
}

export interface OwnTemplate {
  id: string
  kind: OwnTemplateKind
  name: string
  description: string
  status: TemplateStatus
  /** the asset it was made from (it may be gone since) */
  sourceId: string | null
  /** what it carries, in words ("App Orders", "Tables Orders, Customers") */
  contains: string[]
  createdBy: string | null
  createdOn: string
  modifiedOn: string
  /** PA Studio community: who it came from (a shared asset or a public listing); absent for one the person made */
  origin?: { from: string; name: string; via: 'conversation' | 'listing' } | null
}

export interface SaveOwnTemplateRequest { kind: OwnTemplateKind; sourceId: string; name: string; description?: string; status?: TemplateStatus }

export interface UseOwnTemplateResult {
  kind: OwnTemplateKind
  /** the copy that was made */
  created: { id: string; name: string }
  tables: { created: { id: string; name: string }[]; reused: { id: string; name: string }[] }
  warnings: string[]
}
