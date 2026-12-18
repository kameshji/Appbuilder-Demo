/**
 * PA Studio, WhatsApp Business (official API): its one table (docs/plan/whatsapp-cloud-api.md). CREATE ... IF NOT
 * EXISTS: idempotent, run on every start; unused in the suite.
 *
 *   ab_pa_wa_messages   every message to and from the business number through the official API: who (the number, the
 *                       name the customer chose in WhatsApp, the customer of the books it matched), the text, the
 *                       state of a sent message, and whether the owner has seen an incoming one. Kept on this computer
 *                       only, like the rest of the books; the owner deletes a conversation when he wants.
 *
 * Unlike the suite's message log (../whatsapp/ddl.ts, which keeps no text), the text is kept here: it is the owner's own
 * conversation with his own customers, read by nobody else. The settings (ids, the sealed token) live in the suite's
 * ab_whatsapp_settings under the key "pa.config"; opt-ins in its ab_whatsapp_optins (one record per number).
 */
export const PA_WHATSAPP_TABLES = ['ab_pa_wa_messages']

export function paWhatsappDdl(schema: string): string[] {
  const t = `"${schema}"."ab_pa_wa_messages"`
  return [
    `CREATE TABLE IF NOT EXISTS ${t} (
      id text PRIMARY KEY,
      direction text NOT NULL,
      phone text NOT NULL,
      name text NOT NULL DEFAULT '',
      party_id text NULL,
      kind text NOT NULL,
      body text NOT NULL DEFAULT '',
      media_id text NOT NULL DEFAULT '',
      template text NULL,
      status text NOT NULL,
      error text NULL,
      provider_id text NULL,
      reply_to text NULL,
      category text NULL,
      seen boolean NOT NULL DEFAULT false,
      sent_by text NULL,
      at timestamptz NOT NULL,
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "ab_pa_wa_messages_provider" ON ${t} (provider_id) WHERE provider_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS "ab_pa_wa_messages_phone" ON ${t} (phone, at DESC)`,
  ]
}
