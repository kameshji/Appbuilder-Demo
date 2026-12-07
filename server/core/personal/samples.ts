/**
 * PA Studio: the ready-made apps that come with the program (AI-first plan, phase 1: docs/plan/ai-first-restructure.md).
 * The packages are the same files as docs/samples (the gift page); here they ship with the server so Home can offer them
 * with one click. The page imports a package through the normal app import (POST /apps/import), so nothing new is
 * trusted here: this only hands out two fixed files.
 *
 *   GET /api/v1/personal/samples        the list: id, name, what it is for, size
 *   GET /api/v1/personal/samples/:id    { yaml } of one package
 */
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from './edition.ts'

export interface SampleApp { id: string; name: string; text: string; tables: string[]; bytes: number }

const DIR = path.join(import.meta.dirname, 'samples')
export const SAMPLES: Omit<SampleApp, 'bytes'>[] = [
  { id: 'rentals', name: 'Rentals', text: 'Buildings and units, tenants and leases, monthly rent with payments, and repairs.', tables: ['Properties', 'Units', 'Tenants', 'Leases', 'Rent', 'Repairs'] },
  { id: 'daily-rounds', name: 'Daily Rounds', text: 'A delivery round such as milk or newspapers: routes, customers, holiday pauses, the morning sheet and monthly bills.', tables: ['Routes', 'Customers', 'Products', 'Subscriptions', 'Pauses', 'Deliveries', 'Bills', 'Payments'] },
]
const file = (id: string) => path.join(DIR, `${id}.app.yaml`)

export function sampleList(): SampleApp[] {
  return SAMPLES.filter((s) => fs.existsSync(file(s.id))).map((s) => ({ ...s, bytes: fs.statSync(file(s.id)).size }))
}

export function personalSampleRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'user' as const, noEnvironment: true }
  const need = () => { if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.') }
  router.add('GET', '/personal/samples', async () => { need(); return sampleList() }, opts)
  router.add('GET', '/personal/samples/:id', async (ctx) => {
    need()
    const s = SAMPLES.find((x) => x.id === ctx.params.id)
    if (!s || !fs.existsSync(file(s.id))) throw new HttpError(404, 'not-found', 'There is no such ready-made app.')
    return { id: s.id, name: s.name, yaml: fs.readFileSync(file(s.id), 'utf8') }
  }, opts)
}
