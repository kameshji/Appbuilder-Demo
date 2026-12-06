/**
 * Mail providers' settings (PA Studio Mail, D93). Researched on 6 Dec 2026 from the providers' help pages; the table
 * with sources is in docs/plan/personal-mail-spec.md. `sentCopy`: 'provider' when the provider files a copy of what
 * its SMTP sends in the Sent folder itself (appending would make a second copy); 'append' otherwise.
 */
import type { ImapSecurity } from './imap.ts'
import type { SmtpSecurity } from '../identity/smtp.ts'

export type SentCopy = 'append' | 'provider'
export type MailAuth = 'password' | 'oauth2'

export interface MailPreset {
  key: string
  label: string
  imap: { host: string; port: number; security: ImapSecurity }
  smtp: { host: string; port: number; security: SmtpSecurity }
  sentCopy: SentCopy
  auth: MailAuth
  /** what the person needs to know before signing in (shown on the form) */
  help: string
  /** '{domain}' in a host is the address's domain */
  domains?: string[]
}

export const MAIL_PRESETS: MailPreset[] = [
  {
    key: 'stackcp', label: 'StackCP / 20i (own domain)',
    imap: { host: 'imap.stackmail.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.stackmail.com', port: 465, security: 'tls' },
    sentCopy: 'append', auth: 'password',
    help: 'Your full e-mail address and the mailbox password you set in StackCP (Email > Mailboxes).',
  },
  {
    key: 'gmail', label: 'Gmail / Google Workspace',
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    sentCopy: 'provider', auth: 'password', domains: ['gmail.com', 'googlemail.com'],
    help: 'Use an app password, not your Google password: turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords. Workspace: your administrator must allow it.',
  },
  {
    key: 'outlook', label: 'Outlook.com / Microsoft 365',
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' }, smtp: { host: 'smtp-mail.outlook.com', port: 587, security: 'starttls' },
    sentCopy: 'provider', auth: 'oauth2', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    help: 'Microsoft accepts only "Sign in with Microsoft" (OAuth) for mail programs; passwords and app passwords no longer work. This needs an app registered in Microsoft Entra first (see the Mail guide).',
  },
  {
    key: 'yahoo', label: 'Yahoo Mail',
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    sentCopy: 'append', auth: 'password', domains: ['yahoo.com', 'yahoo.co.in', 'ymail.com', 'rocketmail.com'],
    help: 'Use an app password: Yahoo account > Account security > Generate app password.',
  },
  {
    key: 'zoho', label: 'Zoho Mail',
    imap: { host: 'imap.zoho.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.zoho.com', port: 465, security: 'tls' },
    sentCopy: 'provider', auth: 'password', domains: ['zoho.com', 'zohomail.com'],
    help: 'Turn on "IMAP access" in Zoho Mail settings first. With two-factor sign-in, use an application-specific password. Paid domain accounts use imappro / smtppro.',
  },
  {
    key: 'zoho-in', label: 'Zoho Mail (India, zoho.in)',
    imap: { host: 'imap.zoho.in', port: 993, security: 'tls' }, smtp: { host: 'smtp.zoho.in', port: 465, security: 'tls' },
    sentCopy: 'provider', auth: 'password', domains: ['zoho.in', 'zohomail.in'],
    help: 'Accounts in Zoho\'s India data centre. Turn on "IMAP access" first; with two-factor sign-in use an application-specific password. Paid domain accounts use imappro.zoho.in / smtppro.zoho.in.',
  },
  {
    key: 'icloud', label: 'iCloud Mail',
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    sentCopy: 'append', auth: 'password', domains: ['icloud.com', 'me.com', 'mac.com'],
    help: 'Use an app-specific password from account.apple.com (two-factor authentication must be on).',
  },
  {
    key: 'other', label: 'Other (enter the settings)',
    imap: { host: '', port: 993, security: 'tls' }, smtp: { host: '', port: 465, security: 'tls' },
    sentCopy: 'append', auth: 'password',
    help: 'Your provider\'s help pages list the IMAP and SMTP servers. Prefer port 993 (TLS) for IMAP and 465 (TLS) or 587 (STARTTLS) for SMTP.',
  },
]

export const presetByKey = (key: string): MailPreset | undefined => MAIL_PRESETS.find((p) => p.key === key)
