/**
 * PA Studio, WhatsApp Business through Pothipath's gateway (docs/plan/whatsapp-cloud-api.md, section 14): Pothipath is
 * Meta's Tech Provider; the owner connects their own number with Meta's Embedded Signup and pays Meta directly. The App
 * secret and the owner's Meta token stay on the gateway (gateway/site/app/whatsapp.php); this computer only asks the
 * gateway, signed with its device key, to send, and collects the webhook changes the gateway queued for its licence.
 */
import { OutboundError } from '../actions/outbound.ts'
import { GatewayError, type WaGatewayAccount, type WaGatewayItem, type WaGatewaySend } from '../cloud/gateway-client.ts'
import { gatewayDevice, withLicence } from '../cloud/index.ts'
import { whatsappEndpoint } from '../personal/edition.ts'
import type { CoreServices } from '../services.ts'
import { templatesOf, type WaCloud } from './client.ts'

export type { WaGatewayAccount, WaGatewayItem }

/** what PA Studio needs from the gateway */
export interface WaGateway {
  connect(): Promise<{ url: string }>
  account(refresh?: boolean): Promise<WaGatewayAccount>
  register(pin: string): Promise<WaGatewayAccount>
  disconnect(): Promise<WaGatewayAccount>
  send(body: WaGatewaySend): Promise<{ id: string; waId: string }>
  templates(): Promise<{ data: unknown[] }>
  inbox(): Promise<{ items: WaGatewayItem[]; more: boolean }>
  ack(upTo: number): Promise<number>
}

/** the real one: this computer's registration at the gateway (one key for everything it does there) */
export function realGateway(services: CoreServices): WaGateway {
  const run = async <T>(fn: (c: Awaited<ReturnType<typeof gatewayDevice>>['client']) => Promise<T>): Promise<T> => {
    const d = await gatewayDevice(services, whatsappEndpoint(services))
    return withLicence(services, d, () => fn(d.client))
  }
  return {
    connect: () => run((c) => c.waConnect()),
    account: (refresh) => run((c) => c.waAccount(refresh)),
    register: (pin) => run((c) => c.waRegister(pin)),
    disconnect: () => run((c) => c.waDisconnect()),
    send: (b) => run((c) => c.waSend(b)),
    templates: () => run((c) => c.waTemplates()),
    inbox: () => run((c) => c.waInbox()),
    ack: (upTo) => run((c) => c.waAck(upTo)),
  }
}

let forTests: ((services: CoreServices) => WaGateway) | null = null
/** tests only: stand in for the gateway (null puts the real one back) */
export function setGatewayForTests(f: ((services: CoreServices) => WaGateway) | null): void { forTests = f }
export const gatewayFor = (services: CoreServices): WaGateway => (forTests ?? realGateway)(services)

/** the gateway's refusal in the words the send path understands */
export function outboundOf(e: unknown): unknown {
  if (!(e instanceof GatewayError)) return e
  if (e.status === 0) return new OutboundError('network', 'PA Studio\'s cloud could not be reached. Check the internet connection and try again.', true)
  if (e.code === 'rate_limited') return new OutboundError('rate_limited', e.message, true, 429)
  return new OutboundError('upstream', e.message, false, e.status)
}
const wrap = <T>(p: Promise<T>): Promise<T> => p.catch((e) => { throw outboundOf(e) })

/** sending and templates through the gateway, with the owner's token that stays there */
export function gatewayCloud(gw: WaGateway): WaCloud {
  const sent = (r: { id: string; waId: string }) => {
    if (!r.id) throw new OutboundError('upstream', 'The answer had no message id; the message may not have been sent.')
    return { id: r.id.slice(0, 200), waId: String(r.waId ?? '').slice(0, 20) }
  }
  return {
    sendText: async (to, text) => sent(await wrap(gw.send({ to, text }))),
    sendTemplate: async (to, t) => sent(await wrap(gw.send({ to, template: { name: t.name, language: t.language, body: t.body } }))),
    templates: async () => templatesOf(await wrap(gw.templates())),
    async number() {
      const a = await wrap(gw.account(true))
      return { displayNumber: String(a.displayNumber ?? ''), verifiedName: String(a.verifiedName ?? ''), quality: String(a.quality ?? '') }
    },
  }
}

/** a queued "messages" change as the delivery Meta sent (the shape parseDelivery and the suite's handler read) */
export const deliveryOf = (item: WaGatewayItem) => ({ object: 'whatsapp_business_account', entry: [{ id: item.wabaId, changes: [{ field: item.field, value: item.value }] }] })

/** account_update events after which the connection's state is asked again (number removed, account banned or deleted) */
export const ACCOUNT_EVENTS_TO_CHECK = new Set(['PARTNER_REMOVED', 'ACCOUNT_DELETED', 'ACCOUNT_OFFBOARDED', 'ACCOUNT_RECONNECTED', 'DISABLED_UPDATE', 'ACCOUNT_RESTRICTION', 'ACCOUNT_VIOLATION'])
