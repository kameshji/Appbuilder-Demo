/**
 * Browser calls of the templates catalogue (server mode only; docs/dev/templates.md "Routes"). Same conventions as
 * src/portal/environmentApi.ts: same-origin session, CSRF header, the current environment's header.
 */
import { PlatformError } from '@/platform'
import { API_BASE, CSRF_HEADER } from '@/platform/http'
import { environmentHeaders } from '@/platform/environments'
import { getJson, toError } from '@/portal/serverApi'
import type {
  TemplateDetail, TemplateInstallRecord, TemplateInstallResult, TemplatePlanResponse, TemplateSummary, TemplateUseRequest, UninstallPlan, UpgradePlan,
  TemplateStatus,
} from './format'
import type { OwnTemplate, SaveOwnTemplateRequest, UseOwnTemplateResult } from './own'

async function send<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method, credentials: 'same-origin',
      headers: { [CSRF_HEADER]: '1', 'Content-Type': 'application/json', ...environmentHeaders() },
      body: JSON.stringify(body ?? {}),
    })
  } catch {
    throw new PlatformError('unavailable', 'The server cannot be reached.')
  }
  if (!res.ok) throw await toError(res)
  return (await res.json()) as T
}

const enc = encodeURIComponent

export const fetchCatalogue = async (): Promise<TemplateSummary[]> => (await getJson<{ items: TemplateSummary[] }>('/templates')).items
export const fetchTemplate = (id: string): Promise<TemplateDetail> => getJson<TemplateDetail>(`/templates/${enc(id)}`)
export const fetchInstalled = async (): Promise<TemplateInstallRecord[]> => (await getJson<{ items: TemplateInstallRecord[] }>('/templates/installed')).items
export const planTemplate = (id: string, req: TemplateUseRequest): Promise<TemplatePlanResponse> => send(`/templates/${enc(id)}/plan`, req)
export const installTemplate = (id: string, req: TemplateUseRequest): Promise<TemplateInstallResult> => send(`/templates/${enc(id)}/install`, req)
export const planUninstall = (installId: string, deleteTables: boolean): Promise<UninstallPlan> => send(`/templates/installed/${enc(installId)}/uninstall/plan`, { deleteTables })
export const uninstall = (installId: string, b: { confirm: string; deleteTables: boolean; confirmText?: string; proceedWithoutBackup?: boolean }): Promise<UninstallPlan> => send(`/templates/installed/${enc(installId)}/uninstall`, b)
export const planUpgrade = (installId: string, choices: Record<string, 'keep' | 'replace'>): Promise<UpgradePlan> => send(`/templates/installed/${enc(installId)}/upgrade/plan`, { choices })
export const upgrade = (installId: string, b: { confirm: string; choices: Record<string, 'keep' | 'replace'>; proceedWithoutBackup?: boolean; acceptWidening?: boolean }): Promise<UpgradePlan> => send(`/templates/installed/${enc(installId)}/upgrade`, b)
/** format 2: "Switch on these flows" (administrators) */
export const enableFlows = async (installId: string, enable: string[]): Promise<TemplateInstallRecord> => (await send<{ install: TemplateInstallRecord }>(`/templates/installed/${enc(installId)}/flows`, { enable })).install
/** format 2: "Remove sample data" */
export const removeSample = (installId: string): Promise<{ install: TemplateInstallRecord; removed: number; kept: { table: string; id: string; reason: string }[] }> => send(`/templates/installed/${enc(installId)}/sample/remove`, {})

/* own templates and template status (docs/dev/templates.md "Own templates", "Status") */
export const fetchOwnTemplates = async (): Promise<OwnTemplate[]> => (await getJson<{ items: OwnTemplate[] }>('/templates/own')).items
export const saveOwnTemplate = async (req: SaveOwnTemplateRequest): Promise<OwnTemplate> => (await send<{ template: OwnTemplate }>('/templates/own', req)).template
export const updateOwnTemplate = async (id: string, b: { name?: string; description?: string; status?: TemplateStatus }): Promise<OwnTemplate> => (await send<{ template: OwnTemplate }>(`/templates/own/${enc(id)}`, b, 'PATCH')).template
export const deleteOwnTemplate = (id: string): Promise<{ ok: true }> => send(`/templates/own/${enc(id)}`, undefined, 'DELETE')
export const useOwnTemplate = (id: string, name?: string): Promise<UseOwnTemplateResult> => send(`/templates/own/${enc(id)}/use`, name ? { name } : {})
export const setBuiltinStatus = (id: string, status: TemplateStatus): Promise<{ id: string; status: TemplateStatus }> => send(`/templates/${enc(id)}/status`, { status }, 'PUT')
