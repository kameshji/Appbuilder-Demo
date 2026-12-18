/**
 * Mail providers' settings (PA Studio Mail, D93). Researched on 6 Dec 2026 from the providers' help pages (Microsoft's
 * OAuth hosts on 18 Dec 2026); the table with sources is in docs/plan/personal-mail-spec.md. `sentCopy`: 'provider'
 * when the provider files a copy of what its SMTP sends in the Sent folder itself (appending would make a second copy);
 * 'append' otherwise.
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
  /** what the person needs to know before signing in (shown on the form), in plain words */
  help: string
  /** the steps, in order (shown as a numbered list under `help`) */
  steps?: string[]
  /** where the app password is made (opened by the person; PA Studio never visits it) */
  link?: { label: string; url: string }
  /**
   * the address domains this provider serves, for picking it from the address: exact names, or 'name.*' for the same
   * name under any country ending (yahoo.co.in, hotmail.co.uk). Workspace and own domains: none (Other, or by hand).
   */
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
    help: 'Gmail needs an app password here, not your Google password.',
    steps: [
      'Turn on 2-Step Verification in your Google Account (Security).',
      'Open App passwords, type a name such as "PA Studio" and create it.',
      'Paste the 16 letters below as the app password.',
      'Google Workspace: your administrator must allow app passwords. Pick this provider by hand for your own domain.',
    ],
    link: { label: 'Google App passwords', url: 'https://myaccount.google.com/apppasswords' },
  },
  {
    key: 'outlook', label: 'Outlook.com / Hotmail / Microsoft 365',
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    sentCopy: 'provider', auth: 'oauth2', domains: ['outlook.*', 'hotmail.*', 'live.*', 'msn.com', 'passport.com'],
    help: 'Microsoft accepts only "Sign in with Microsoft" for mail programs; passwords and app passwords no longer work. You sign in on Microsoft\'s own page, and PA Studio keeps only the permission to read and send your mail.',
  },
  {
    key: 'yahoo', label: 'Yahoo Mail',
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    sentCopy: 'append', auth: 'password', domains: ['yahoo.*', 'ymail.com', 'rocketmail.com'],
    help: 'Yahoo needs an app password here, not your Yahoo password.',
    steps: ['Open Yahoo Account security.', 'Choose "Generate app password", name it "PA Studio" and create it.', 'Paste it below as the app password.'],
    link: { label: 'Yahoo Account security', url: 'https://login.yahoo.com/account/security' },
  },
  {
    key: 'zoho', label: 'Zoho Mail',
    imap: { host: 'imap.zoho.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.zoho.com', port: 465, security: 'tls' },
    sentCopy: 'provider', auth: 'password', domains: ['zoho.com', 'zohomail.com'],
    help: 'Zoho reads mail into other programs only after you turn on IMAP.',
    steps: [
      'In Zoho Mail: Settings > Mail Accounts > IMAP, turn on "IMAP Access".',
      'With two-factor sign-in on: make an application-specific password in Zoho Accounts > Security > App Passwords, and use it below.',
      'A paid account on your own domain: open Server settings and use imappro.zoho.com and smtppro.zoho.com.',
    ],
    link: { label: 'Zoho App Passwords', url: 'https://accounts.zoho.com/home#security/app_password' },
  },
  {
    key: 'zoho-in', label: 'Zoho Mail (India, zoho.in)',
    imap: { host: 'imap.zoho.in', port: 993, security: 'tls' }, smtp: { host: 'smtp.zoho.in', port: 465, security: 'tls' },
    sentCopy: 'provider', auth: 'password', domains: ['zoho.in', 'zohomail.in'],
    help: 'Accounts in Zoho\'s India data centre. Zoho reads mail into other programs only after you turn on IMAP.',
    steps: [
      'In Zoho Mail: Settings > Mail Accounts > IMAP, turn on "IMAP Access".',
      'With two-factor sign-in on: make an application-specific password in Zoho Accounts > Security > App Passwords, and use it below.',
      'A paid account on your own domain: open Server settings and use imappro.zoho.in and smtppro.zoho.in.',
    ],
    link: { label: 'Zoho App Passwords (India)', url: 'https://accounts.zoho.in/home#security/app_password' },
  },
  {
    key: 'icloud', label: 'iCloud Mail',
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    sentCopy: 'append', auth: 'password', domains: ['icloud.com', 'me.com', 'mac.com'],
    help: 'iCloud needs an app-specific password here, not your Apple Account password.',
    steps: ['Two-factor authentication must be on for your Apple Account.', 'At account.apple.com: Sign-In and Security > App-Specific Passwords, make one named "PA Studio".', 'Paste it below as the app password.'],
    link: { label: 'Apple Account', url: 'https://account.apple.com' },
  },
  {
    key: 'other', label: 'Other (enter the settings)',
    imap: { host: '', port: 993, security: 'tls' }, smtp: { host: '', port: 465, security: 'tls' },
    sentCopy: 'append', auth: 'password',
    help: 'Your provider\'s help pages list the IMAP and SMTP servers. Prefer port 993 (TLS) for IMAP and 465 (TLS) or 587 (STARTTLS) for SMTP. Google Workspace and Microsoft 365 on your own domain: pick Gmail or Outlook by hand.',
  },
]

export const presetByKey = (key: string): MailPreset | undefined => MAIL_PRESETS.find((p) => p.key === key)

/** does an address's domain fall under one of a preset's `domains` ('name.*': any country ending of the name) */
export function domainMatches(domain: string, patterns: string[]): boolean {
  const d = domain.trim().toLowerCase()
  return patterns.some((p) => {
    if (!p.endsWith('.*')) return d === p
    const rest = d.slice(p.length - 1)
    return d.startsWith(p.slice(0, -1)) && /^[a-z]{2,6}(\.[a-z]{2,3})?$/.test(rest)
  })
}

/** the preset of an address by its domain (gmail.com -> gmail), or null for an own or unknown domain */
export function presetForEmail(email: string, presets: MailPreset[] = MAIL_PRESETS): MailPreset | null {
  const at = email.lastIndexOf('@')
  if (at < 1) return null
  const domain = email.slice(at + 1)
  return presets.find((p) => p.domains && domainMatches(domain, p.domains)) ?? null
}
