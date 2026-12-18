/**
 * The business tables of PA Studio (index.ts; docs/plan/pa-business-core.md). CREATE ... IF NOT EXISTS: idempotent,
 * run on every start, after the ledger's tables (the parties table gets three columns here).
 *
 * Customers, suppliers, products and services are the ledger's own tables (ab_gst_parties, ab_gst_items) and a sale by
 * a GST-registered business is the ledger's tax invoice (ab_gst_documents): one place for each fact. What the ledger
 * does not have lives here: staff and their pay, plain bills (a business not registered for GST issues no tax
 * invoice) and the money paid against any bill. Amounts are whole paise.
 */
export const BUSINESS_TABLES = ['ab_biz_employees', 'ab_biz_pay', 'ab_biz_bills', 'ab_biz_bill_lines', 'ab_biz_payments']

export function businessEnvironmentDdl(schema: string): string[] {
  const E = (t: string) => `"${schema}"."${t}"`
  return [
    // phone, e-mail and a note for a customer or supplier (the ledger keeps what a GST document needs)
    `ALTER TABLE ${E('ab_gst_parties')} ADD COLUMN IF NOT EXISTS phone text NOT NULL DEFAULT ''`,
    `ALTER TABLE ${E('ab_gst_parties')} ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT ''`,
    `ALTER TABLE ${E('ab_gst_parties')} ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT ''`,
    // staff. user_id: the person's row in Users when they have a sign-in of their own (a team install); added_by: who added them
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_employees')} (
      id text PRIMARY KEY,
      name text NOT NULL,
      phone text NOT NULL DEFAULT '',
      email text NOT NULL DEFAULT '',
      role text NOT NULL DEFAULT '',
      pay_type text NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily')),
      pay_rate bigint NOT NULL DEFAULT 0,
      joined_on date NULL,
      left_on date NULL,
      user_id text NULL,
      notes text NOT NULL DEFAULT '',
      active boolean NOT NULL DEFAULT true,
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    // one pay per person per month; net = base + bonus - deductions; posted to the books as one journal
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_pay')} (
      id text PRIMARY KEY,
      employee_id text NOT NULL,
      month text NOT NULL,
      days numeric(6,2) NULL,
      base bigint NOT NULL DEFAULT 0,
      bonus bigint NOT NULL DEFAULT 0,
      deductions bigint NOT NULL DEFAULT 0,
      net bigint NOT NULL DEFAULT 0,
      paid_on date NOT NULL,
      money_account text NOT NULL DEFAULT 'cash',
      journal_id text NULL,
      notes text NOT NULL DEFAULT '',
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      UNIQUE (employee_id, month)
    )`,
    // a plain bill: a sale or a purchase without GST figures. state cancelled: its journal was reversed, its number stays
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_bills')} (
      id text PRIMARY KEY,
      direction text NOT NULL CHECK (direction IN ('sale', 'purchase')),
      number text NOT NULL,
      date date NOT NULL,
      party_id text NULL,
      total bigint NOT NULL DEFAULT 0,
      ref text NOT NULL DEFAULT '',
      notes text NOT NULL DEFAULT '',
      state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'cancelled')),
      journal_id text NULL,
      cancel_journal_id text NULL,
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_biz_bills_date" ON ${E('ab_biz_bills')} (direction, date)`,
    // an opening balance: what someone owed (sale) or was owed (purchase) on the day the business started using PA Studio.
    // No lines; posted against Capital, so it is not a sale or a purchase of this year
    `ALTER TABLE ${E('ab_biz_bills')} ADD COLUMN IF NOT EXISTS opening boolean NOT NULL DEFAULT false`,
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_bill_lines')} (
      bill_id text NOT NULL,
      line_no integer NOT NULL,
      item_id text NULL,
      description text NOT NULL DEFAULT '',
      quantity numeric(18,3) NOT NULL DEFAULT 1,
      unit_price numeric(18,4) NOT NULL DEFAULT 0,
      amount bigint NOT NULL DEFAULT 0,
      PRIMARY KEY (bill_id, line_no)
    )`,
    // money received (in) or paid (out), against a plain bill, a GST document or nothing (on account)
    `CREATE TABLE IF NOT EXISTS ${E('ab_biz_payments')} (
      id text PRIMARY KEY,
      direction text NOT NULL CHECK (direction IN ('in', 'out')),
      date date NOT NULL,
      party_id text NULL,
      amount bigint NOT NULL,
      money_account text NOT NULL DEFAULT 'cash',
      against_kind text NULL,
      against_id text NULL,
      journal_id text NULL,
      reversed boolean NOT NULL DEFAULT false,
      note text NOT NULL DEFAULT '',
      added_by text NULL,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_biz_payments_against" ON ${E('ab_biz_payments')} (against_id)`,
  ]
}
