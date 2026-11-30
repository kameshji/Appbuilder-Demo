/**
 * Common services for a new connection ("Start from a common service" in the connection dialog). A preset fills the
 * form: connection type, base address, sign-in method, header names, allowed hosts and, for HTTP connections, a few
 * ready actions. The person then pastes only their own key and can still change every field.
 *
 * Plain data with no React and no browser imports, so the server or a test can read it too. Rules (connectorPresets.test.ts):
 *  - never a real key, token or password: settings hold names and addresses only;
 *  - base addresses use https, except Ollama on this computer (http://127.0.0.1:11434);
 *  - a preset never sets allowPrivateNetwork: loopback and private addresses stay refused until the person turns it on
 *    (server/core/actions/outbound.ts), and the Ollama preset says so in its note;
 *  - allowed hosts come from the preset and are shown in the form.
 *
 * Limits of the HTTP connector that presets work around (docs/dev/connectors.md "Common services"):
 *  - a ready action sends a JSON body; services that only take form bodies (Stripe, Twilio and Mailgun sends) get
 *    read actions, and the note points to the built-in request action, which can send a form body;
 *  - a key that is part of the address (Slack, Teams and Discord webhooks, Telegram bot token) is saved as the base
 *    address, which is a setting and not encrypted. The preset's note says so.
 */
import type { ConnectorKind } from '../platform/contracts.ts'

export type PresetCategory = 'AI' | 'Messaging' | 'Email' | 'Payments' | 'Productivity' | 'Developer' | 'CRM' | 'Storage'
export const PRESET_CATEGORIES: { key: PresetCategory; label: string }[] = [
  { key: 'AI', label: 'AI' },
  { key: 'Messaging', label: 'Messaging and SMS' },
  { key: 'Email', label: 'Email' },
  { key: 'Payments', label: 'Payments' },
  { key: 'Productivity', label: 'Productivity' },
  { key: 'Developer', label: 'Developer' },
  { key: 'CRM', label: 'CRM and stores' },
  { key: 'Storage', label: 'Storage' },
]

/** the connection types a preset may use */
export const PRESET_CONNECTORS = ['http', 'email', 'whatsapp', 'gsheets'] as const satisfies readonly ConnectorKind[]
export type PresetConnector = (typeof PRESET_CONNECTORS)[number]

/**
 * What the person pastes, and where it goes:
 *  apiKey | token | basic | oauth2cc  the HTTP form's own secret fields (authMode apiKey / bearer / basic / oauth2cc)
 *  header          a secret header: `prefix` + the pasted key, sent as `header` (stored encrypted with the secrets)
 *  url             the key is part of the address: `template` with {key} becomes the base address (NOT encrypted)
 *  serviceAccount  a Google service-account key file (Google Sheets connection)
 *  whatsapp        the WhatsApp connection's own fields
 *  relay           nothing here: the install's mail relay holds the password (Email connection)
 *  none            no key (Ollama on this computer)
 */
export type PresetSecret =
  | { kind: 'apiKey' | 'token' | 'basic' | 'oauth2cc' | 'serviceAccount' | 'whatsapp' | 'relay' | 'none'; label: string }
  | { kind: 'header'; label: string; header: string; prefix: string }
  | { kind: 'url'; label: string; template: string }

export interface PresetInput { type: 'string' | 'number' | 'integer' | 'boolean'; description?: string; required?: boolean }
/** a ready custom action of an HTTP connection (the server checks it: server/core/actions/http.ts checkCustomAction) */
export interface PresetAction {
  id: string
  title: string
  description: string
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** relative to the base address; {{input}} inserts an input */
  path: string
  inputs: Record<string, PresetInput>
  /** inputs sent as query parameters */
  query?: string[]
  /** inputs sent as top-level fields of a JSON body */
  bodyFields?: string[]
  /** a JSON body template; an exact "{{x}}" keeps the type of x */
  bodyTemplate?: unknown
  outputPath?: string
}

export interface ConnectorPreset {
  key: string
  name: string
  category: PresetCategory
  description: string
  connector: PresetConnector
  /** settings put into the form (never a secret; never allowPrivateNetwork) */
  settings: Record<string, string>
  /** the person types their own base address; this shows its shape (base address left blank) */
  ownAddress?: string
  secret: PresetSecret
  /** the service's own page where the person gets the key */
  keyUrl: string
  /** the API reference the settings come from */
  docsUrl: string
  /** shown above the form: what to check or change */
  note?: string
  actions?: PresetAction[]
}

const s = (description: string, required = true): PresetInput => ({ type: 'string', description, required })
const json = (o: Record<string, string>) => JSON.stringify(o)

/** OpenAI-style chat completions (OpenAI, Groq, Mistral) */
const chatActions = (example: string): PresetAction[] => [
  {
    id: 'chat', title: 'Chat', description: 'Send one message and get the reply.', method: 'POST', path: '/chat/completions',
    inputs: { model: s(`Model id, for example ${example}`), prompt: s('Your message') },
    bodyTemplate: { model: '{{model}}', messages: [{ role: 'user', content: '{{prompt}}' }] },
    outputPath: 'choices.0.message.content',
  },
  { id: 'listModels', title: 'List models', description: 'The models your key may use.', method: 'GET', path: '/models', inputs: {} },
]

export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  /* ------------------------------------------------------------------ AI */
  {
    key: 'openai', name: 'OpenAI', category: 'AI', description: 'GPT models: chat and text.', connector: 'http',
    settings: { baseUrl: 'https://api.openai.com/v1', allowedHosts: 'api.openai.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API key' },
    keyUrl: 'https://platform.openai.com/api-keys', docsUrl: 'https://platform.openai.com/docs/api-reference',
    actions: chatActions('gpt-4o-mini'),
  },
  {
    key: 'anthropic', name: 'Anthropic Claude', category: 'AI', description: 'Claude models: chat and text.', connector: 'http',
    settings: { baseUrl: 'https://api.anthropic.com/v1', allowedHosts: 'api.anthropic.com', authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'x-api-key', defaultHeaders: json({ 'anthropic-version': '2023-06-01' }) },
    secret: { kind: 'apiKey', label: 'API key' },
    keyUrl: 'https://console.anthropic.com/settings/keys', docsUrl: 'https://docs.anthropic.com/en/api/messages',
    actions: [
      {
        id: 'message', title: 'Message', description: 'Send one message and get the reply.', method: 'POST', path: '/messages',
        inputs: { model: s('Model id from the Anthropic docs'), prompt: s('Your message'), maxTokens: { type: 'integer', description: 'Longest reply, in tokens (for example 1024)', required: true } },
        bodyTemplate: { model: '{{model}}', max_tokens: '{{maxTokens}}', messages: [{ role: 'user', content: '{{prompt}}' }] },
        outputPath: 'content.0.text',
      },
      { id: 'listModels', title: 'List models', description: 'The models your key may use.', method: 'GET', path: '/models', inputs: {} },
    ],
  },
  {
    key: 'gemini', name: 'Google Gemini', category: 'AI', description: 'Gemini models: chat and text.', connector: 'http',
    settings: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', allowedHosts: 'generativelanguage.googleapis.com', authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'x-goog-api-key' },
    secret: { kind: 'apiKey', label: 'API key' },
    keyUrl: 'https://aistudio.google.com/app/apikey', docsUrl: 'https://ai.google.dev/api',
    actions: [
      {
        id: 'generate', title: 'Generate', description: 'Send one message and get the reply.', method: 'POST', path: '/models/{{model}}:generateContent',
        inputs: { model: s('Model id, for example gemini-2.0-flash'), prompt: s('Your message') },
        bodyTemplate: { contents: [{ parts: [{ text: '{{prompt}}' }] }] },
        outputPath: 'candidates.0.content.parts.0.text',
      },
      { id: 'listModels', title: 'List models', description: 'The models your key may use.', method: 'GET', path: '/models', inputs: {} },
    ],
  },
  {
    key: 'ollama', name: 'Ollama on this computer', category: 'AI', description: 'Local models, no key, nothing leaves the PC.', connector: 'http',
    settings: { baseUrl: 'http://127.0.0.1:11434', allowedHosts: '127.0.0.1', authMode: 'none' },
    secret: { kind: 'none', label: 'No key' },
    keyUrl: 'https://ollama.com/download', docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
    note: 'Ollama runs on this computer, and connections may not call this computer unless you allow it. Turn on "Allow private network addresses" below for this connection. PA Studio does not turn it on for you. If the server is started with APPBUILDER_OUTBOUND_PRIVATE=deny, it stays refused.',
    actions: [
      {
        id: 'generate', title: 'Generate', description: 'Send one prompt and get the reply.', method: 'POST', path: '/api/generate',
        inputs: { model: s('A model you pulled, for example llama3.2'), prompt: s('Your prompt') },
        bodyTemplate: { model: '{{model}}', prompt: '{{prompt}}', stream: false },
        outputPath: 'response',
      },
      { id: 'listModels', title: 'List models', description: 'The models pulled on this computer.', method: 'GET', path: '/api/tags', inputs: {}, outputPath: 'models' },
    ],
  },
  {
    key: 'groq', name: 'Groq', category: 'AI', description: 'Fast open models, OpenAI-style API.', connector: 'http',
    settings: { baseUrl: 'https://api.groq.com/openai/v1', allowedHosts: 'api.groq.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API key' },
    keyUrl: 'https://console.groq.com/keys', docsUrl: 'https://console.groq.com/docs/api-reference',
    actions: chatActions('llama-3.1-8b-instant'),
  },
  {
    key: 'mistral', name: 'Mistral', category: 'AI', description: 'Mistral models: chat and text.', connector: 'http',
    settings: { baseUrl: 'https://api.mistral.ai/v1', allowedHosts: 'api.mistral.ai', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API key' },
    keyUrl: 'https://console.mistral.ai/api-keys', docsUrl: 'https://docs.mistral.ai/api/',
    actions: chatActions('mistral-small-latest'),
  },

  /* ------------------------------------------------------------------ Messaging and SMS */
  {
    key: 'slack-webhook', name: 'Slack incoming webhook', category: 'Messaging', description: 'Post messages to one Slack channel.', connector: 'http',
    settings: { allowedHosts: 'hooks.slack.com', authMode: 'none' },
    secret: { kind: 'url', label: 'Webhook address', template: '{key}' },
    keyUrl: 'https://api.slack.com/messaging/webhooks', docsUrl: 'https://api.slack.com/messaging/webhooks',
    note: 'The webhook address is the key, and it is saved as the base address, which is not encrypted. To post, use the built-in "request" action: method POST, path left blank, JSON body {"text": "Hello"}.',
  },
  {
    key: 'teams-webhook', name: 'Microsoft Teams webhook', category: 'Messaging', description: 'Post messages to one Teams channel.', connector: 'http',
    settings: { allowedHosts: '*.webhook.office.com, *.logic.azure.com, *.powerplatform.com', authMode: 'none' },
    secret: { kind: 'url', label: 'Webhook address', template: '{key}' },
    keyUrl: 'https://support.microsoft.com/en-us/office/create-incoming-webhooks-with-workflows-for-microsoft-teams-8ae491c7-0394-4861-ba59-055e33f75498',
    docsUrl: 'https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook',
    note: 'The webhook address is the key, and it is saved as the base address, which is not encrypted. Allowed hosts are narrowed to the host of the address you paste. To post, use the built-in "request" action: method POST, path left blank, with the JSON body your Teams workflow expects.',
  },
  {
    key: 'discord-webhook', name: 'Discord webhook', category: 'Messaging', description: 'Post messages to one Discord channel.', connector: 'http',
    settings: { allowedHosts: 'discord.com', authMode: 'none' },
    secret: { kind: 'url', label: 'Webhook address', template: '{key}' },
    keyUrl: 'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks', docsUrl: 'https://discord.com/developers/docs/resources/webhook#execute-webhook',
    note: 'The webhook address is the key, and it is saved as the base address, which is not encrypted. To post, use the built-in "request" action: method POST, path left blank, JSON body {"content": "Hello"}.',
  },
  {
    key: 'telegram-bot', name: 'Telegram bot', category: 'Messaging', description: 'Send messages from your Telegram bot.', connector: 'http',
    settings: { allowedHosts: 'api.telegram.org', authMode: 'none' },
    secret: { kind: 'url', label: 'Bot token', template: 'https://api.telegram.org/bot{key}' },
    keyUrl: 'https://core.telegram.org/bots/features#botfather', docsUrl: 'https://core.telegram.org/bots/api',
    note: 'Telegram puts the bot token in the address, so it is saved as part of the base address, which is not encrypted.',
    actions: [
      { id: 'getMe', title: 'Check the bot', description: 'Answers with the bot\'s name if the token works.', method: 'GET', path: '/getMe', inputs: {}, outputPath: 'result' },
      { id: 'sendMessage', title: 'Send message', description: 'Send a text to a chat.', method: 'POST', path: '/sendMessage', inputs: { chat_id: s('Chat id or @channelname'), text: s('Message text') }, bodyFields: ['chat_id', 'text'], outputPath: 'result' },
    ],
  },
  {
    key: 'whatsapp', name: 'WhatsApp Business', category: 'Messaging', description: 'Template messages to opted-in numbers.', connector: 'whatsapp',
    settings: {},
    secret: { kind: 'whatsapp', label: 'Access token, app secret and verify token' },
    keyUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started', docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api',
    note: 'Uses the WhatsApp connection type, which checks opt-ins before sending. Fill in the ids from WhatsApp Manager.',
  },
  {
    key: 'twilio', name: 'Twilio SMS', category: 'Messaging', description: 'SMS and voice from Twilio.', connector: 'http',
    settings: { baseUrl: 'https://api.twilio.com/2010-04-01', allowedHosts: 'api.twilio.com', authMode: 'basic' },
    secret: { kind: 'basic', label: 'Account SID as user name, Auth Token as password' },
    keyUrl: 'https://console.twilio.com/', docsUrl: 'https://www.twilio.com/docs/usage/api',
    note: 'Type your Account SID as the user name and paste the Auth Token as the password. Twilio takes form bodies, so to send an SMS use the built-in "request" action with a form body (To, From, Body) to /Accounts/<your SID>/Messages.json.',
    actions: [
      { id: 'getAccount', title: 'Account', description: 'Your account details.', method: 'GET', path: '/Accounts/{{accountSid}}.json', inputs: { accountSid: s('Account SID') } },
      { id: 'listMessages', title: 'List messages', description: 'Recent messages.', method: 'GET', path: '/Accounts/{{accountSid}}/Messages.json', inputs: { accountSid: s('Account SID'), PageSize: { type: 'integer', description: 'How many (at most 1000)', required: false } }, query: ['PageSize'], outputPath: 'messages' },
    ],
  },

  /* ------------------------------------------------------------------ Email */
  {
    key: 'smtp-gmail', name: 'Gmail (SMTP)', category: 'Email', description: 'Send email through your Gmail account.', connector: 'email',
    settings: {},
    secret: { kind: 'relay', label: 'App password, entered in the mail relay settings' },
    keyUrl: 'https://myaccount.google.com/apppasswords', docsUrl: 'https://support.google.com/mail/answer/7126229',
    note: 'Email connections send through the install\'s mail relay. Set it in Admin console > Email: host smtp.gmail.com, port 587 (STARTTLS), user name your Gmail address, password an app password (needs 2-Step Verification).',
  },
  {
    key: 'smtp-outlook', name: 'Outlook / Office 365 (SMTP)', category: 'Email', description: 'Send email through Outlook or Microsoft 365.', connector: 'email',
    settings: {},
    secret: { kind: 'relay', label: 'Password, entered in the mail relay settings' },
    keyUrl: 'https://account.microsoft.com/security', docsUrl: 'https://learn.microsoft.com/en-us/exchange/clients-and-mobile-in-exchange-online/authenticated-client-smtp-submission',
    note: 'Email connections send through the install\'s mail relay. Set it in Admin console > Email: host smtp.office365.com, port 587 (STARTTLS), your full email address and its password. Your Microsoft 365 admin may need to turn on SMTP AUTH for the mailbox.',
  },
  {
    key: 'smtp-zoho', name: 'Zoho Mail (SMTP)', category: 'Email', description: 'Send email through Zoho Mail.', connector: 'email',
    settings: {},
    secret: { kind: 'relay', label: 'App password, entered in the mail relay settings' },
    keyUrl: 'https://accounts.zoho.com/home#security/app_password', docsUrl: 'https://www.zoho.com/mail/help/zoho-smtp.html',
    note: 'Email connections send through the install\'s mail relay. Set it in Admin console > Email: host smtp.zoho.com (smtp.zoho.in for accounts in India), port 587 (STARTTLS), your Zoho address and an app password.',
  },
  {
    key: 'sendgrid', name: 'SendGrid', category: 'Email', description: 'Transactional email by API.', connector: 'http',
    settings: { baseUrl: 'https://api.sendgrid.com/v3', allowedHosts: 'api.sendgrid.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API key' },
    keyUrl: 'https://app.sendgrid.com/settings/api_keys', docsUrl: 'https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send',
    actions: [{
      id: 'sendEmail', title: 'Send email', description: 'Send one plain-text email.', method: 'POST', path: '/mail/send',
      inputs: { from: s('A verified sender address'), to: s('Recipient address'), subject: s('Subject'), text: s('Message text') },
      bodyTemplate: { personalizations: [{ to: [{ email: '{{to}}' }] }], from: { email: '{{from}}' }, subject: '{{subject}}', content: [{ type: 'text/plain', value: '{{text}}' }] },
    }],
  },
  {
    key: 'brevo', name: 'Brevo', category: 'Email', description: 'Transactional email by API.', connector: 'http',
    settings: { baseUrl: 'https://api.brevo.com/v3', allowedHosts: 'api.brevo.com', authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'api-key' },
    secret: { kind: 'apiKey', label: 'API key' },
    keyUrl: 'https://app.brevo.com/settings/keys/api', docsUrl: 'https://developers.brevo.com/reference/sendtransacemail',
    actions: [
      {
        id: 'sendEmail', title: 'Send email', description: 'Send one plain-text email.', method: 'POST', path: '/smtp/email',
        inputs: { from: s('A verified sender address'), to: s('Recipient address'), subject: s('Subject'), text: s('Message text') },
        bodyTemplate: { sender: { email: '{{from}}' }, to: [{ email: '{{to}}' }], subject: '{{subject}}', textContent: '{{text}}' },
      },
      { id: 'getAccount', title: 'Account', description: 'Your plan and credits.', method: 'GET', path: '/account', inputs: {} },
    ],
  },
  {
    key: 'mailgun', name: 'Mailgun', category: 'Email', description: 'Transactional email by API.', connector: 'http',
    settings: { baseUrl: 'https://api.mailgun.net/v3', allowedHosts: 'api.mailgun.net, api.eu.mailgun.net', authMode: 'basic', username: 'api' },
    secret: { kind: 'basic', label: 'API key as password (user name "api")' },
    keyUrl: 'https://app.mailgun.com/settings/api_security', docsUrl: 'https://documentation.mailgun.com/docs/mailgun/api-reference/',
    note: 'The user name stays "api"; paste your API key as the password. For an EU account change the base address to https://api.eu.mailgun.net/v3. Mailgun takes form bodies, so to send use the built-in "request" action with a form body (from, to, subject, text) to /<your domain>/messages.',
    actions: [{ id: 'listDomains', title: 'List domains', description: 'Your sending domains.', method: 'GET', path: '/domains', inputs: {}, outputPath: 'items' }],
  },
  {
    key: 'resend', name: 'Resend', category: 'Email', description: 'Transactional email by API.', connector: 'http',
    settings: { baseUrl: 'https://api.resend.com', allowedHosts: 'api.resend.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API key' },
    keyUrl: 'https://resend.com/api-keys', docsUrl: 'https://resend.com/docs/api-reference/emails/send-email',
    actions: [{
      id: 'sendEmail', title: 'Send email', description: 'Send one plain-text email.', method: 'POST', path: '/emails',
      inputs: { from: s('Sender, from a verified domain'), to: s('Recipient address'), subject: s('Subject'), text: s('Message text') }, bodyFields: ['from', 'to', 'subject', 'text'],
    }],
  },

  /* ------------------------------------------------------------------ Payments */
  {
    key: 'razorpay', name: 'Razorpay', category: 'Payments', description: 'Orders and payments (India).', connector: 'http',
    settings: { baseUrl: 'https://api.razorpay.com/v1', allowedHosts: 'api.razorpay.com', authMode: 'basic' },
    secret: { kind: 'basic', label: 'Key Id as user name, Key Secret as password' },
    keyUrl: 'https://dashboard.razorpay.com/app/website-app-settings/api-keys', docsUrl: 'https://razorpay.com/docs/api/',
    note: 'Type the Key Id as the user name and paste the Key Secret as the password. Start with test mode keys (rzp_test_...).',
    actions: [
      {
        id: 'createOrder', title: 'Create order', description: 'An order to take a payment against.', method: 'POST', path: '/orders',
        inputs: { amount: { type: 'integer', description: 'Amount in the smallest unit (paise for INR)', required: true }, currency: s('For example INR'), receipt: s('Your reference', false) }, bodyFields: ['amount', 'currency', 'receipt'],
      },
      { id: 'getPayment', title: 'Get payment', description: 'One payment by id.', method: 'GET', path: '/payments/{{id}}', inputs: { id: s('Payment id (pay_...)') } },
    ],
  },
  {
    key: 'stripe', name: 'Stripe', category: 'Payments', description: 'Payments, customers and invoices.', connector: 'http',
    settings: { baseUrl: 'https://api.stripe.com/v1', allowedHosts: 'api.stripe.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'Secret key' },
    keyUrl: 'https://dashboard.stripe.com/apikeys', docsUrl: 'https://docs.stripe.com/api',
    note: 'Start with a test key (sk_test_...). Stripe takes form bodies, so to create things use the built-in "request" action with a form body.',
    actions: [
      { id: 'getBalance', title: 'Balance', description: 'Your account balance.', method: 'GET', path: '/balance', inputs: {} },
      { id: 'listCustomers', title: 'List customers', description: 'Recent customers.', method: 'GET', path: '/customers', inputs: { limit: { type: 'integer', description: '1 to 100', required: false } }, query: ['limit'], outputPath: 'data' },
    ],
  },
  {
    key: 'paypal', name: 'PayPal', category: 'Payments', description: 'Orders and payments.', connector: 'http',
    settings: { baseUrl: 'https://api-m.paypal.com', allowedHosts: 'api-m.paypal.com', authMode: 'oauth2cc', tokenUrl: 'https://api-m.paypal.com/v1/oauth2/token', clientAuth: 'basic' },
    secret: { kind: 'oauth2cc', label: 'Client id and secret' },
    keyUrl: 'https://developer.paypal.com/dashboard/applications', docsUrl: 'https://developer.paypal.com/api/rest/',
    note: 'Paste the client id and secret of your app. For the sandbox change api-m.paypal.com to api-m.sandbox.paypal.com in the base address, token URL and allowed hosts.',
    actions: [{ id: 'getOrder', title: 'Get order', description: 'One order by id.', method: 'GET', path: '/v2/checkout/orders/{{id}}', inputs: { id: s('Order id') } }],
  },

  /* ------------------------------------------------------------------ Productivity */
  {
    key: 'google-sheets', name: 'Google Sheets', category: 'Productivity', description: 'Use a spreadsheet\'s tabs as tables.', connector: 'gsheets',
    settings: {},
    secret: { kind: 'serviceAccount', label: 'Service-account key (JSON)' },
    keyUrl: 'https://console.cloud.google.com/iam-admin/serviceaccounts', docsUrl: 'https://developers.google.com/workspace/sheets/api/guides/concepts',
    note: 'Uses the Google Sheets connection type. Paste the spreadsheet address and the service-account key, then share the sheet with the service account\'s email.',
  },
  {
    key: 'notion', name: 'Notion', category: 'Productivity', description: 'Pages and databases in Notion.', connector: 'http',
    settings: { baseUrl: 'https://api.notion.com/v1', allowedHosts: 'api.notion.com', authMode: 'bearer', defaultHeaders: json({ 'Notion-Version': '2022-06-28' }) },
    secret: { kind: 'token', label: 'Integration secret' },
    keyUrl: 'https://www.notion.so/profile/integrations', docsUrl: 'https://developers.notion.com/reference/intro',
    note: 'Share each page or database with your integration in Notion, or the API cannot see it.',
    actions: [
      { id: 'search', title: 'Search', description: 'Pages and databases shared with the integration.', method: 'POST', path: '/search', inputs: { query: s('Text to look for', false) }, bodyFields: ['query'], outputPath: 'results' },
      { id: 'getPage', title: 'Get page', description: 'One page by id.', method: 'GET', path: '/pages/{{id}}', inputs: { id: s('Page id') } },
    ],
  },
  {
    key: 'airtable', name: 'Airtable', category: 'Productivity', description: 'Records in your Airtable bases.', connector: 'http',
    settings: { baseUrl: 'https://api.airtable.com/v0', allowedHosts: 'api.airtable.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'Personal access token' },
    keyUrl: 'https://airtable.com/create/tokens', docsUrl: 'https://airtable.com/developers/web/api/introduction',
    actions: [
      { id: 'listRecords', title: 'List records', description: 'Records of one table.', method: 'GET', path: '/{{baseId}}/{{table}}', inputs: { baseId: s('Base id (app...)'), table: s('Table name or id'), maxRecords: { type: 'integer', description: 'At most this many', required: false } }, query: ['maxRecords'], outputPath: 'records' },
      { id: 'whoami', title: 'Who am I', description: 'Checks the token.', method: 'GET', path: '/meta/whoami', inputs: {} },
    ],
  },
  {
    key: 'trello', name: 'Trello', category: 'Productivity', description: 'Boards, lists and cards.', connector: 'http',
    settings: { baseUrl: 'https://api.trello.com/1', allowedHosts: 'api.trello.com', authMode: 'none' },
    secret: { kind: 'header', label: 'Key and token', header: 'Authorization', prefix: 'OAuth ' },
    keyUrl: 'https://trello.com/power-ups/admin', docsUrl: 'https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/',
    note: 'Trello needs your API key and a token together. Paste them as: oauth_consumer_key="YOUR KEY", oauth_token="YOUR TOKEN".',
    actions: [
      { id: 'myBoards', title: 'My boards', description: 'Boards you are a member of.', method: 'GET', path: '/members/me/boards', inputs: {} },
      { id: 'createCard', title: 'Create card', description: 'A new card on a list.', method: 'POST', path: '/cards', inputs: { idList: s('List id'), name: s('Card title'), desc: s('Description', false) }, query: ['idList', 'name', 'desc'] },
    ],
  },
  {
    key: 'todoist', name: 'Todoist', category: 'Productivity', description: 'Tasks and projects.', connector: 'http',
    settings: { baseUrl: 'https://api.todoist.com/api/v1', allowedHosts: 'api.todoist.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'API token' },
    keyUrl: 'https://app.todoist.com/app/settings/integrations/developer', docsUrl: 'https://developer.todoist.com/api/v1/',
    note: 'Uses Todoist API v1 (it replaces the older REST v2).',
    actions: [
      { id: 'listTasks', title: 'List tasks', description: 'Your open tasks.', method: 'GET', path: '/tasks', inputs: {}, outputPath: 'results' },
      { id: 'createTask', title: 'Create task', description: 'A new task.', method: 'POST', path: '/tasks', inputs: { content: s('Task text'), due_string: s('For example "tomorrow 9am"', false) }, bodyFields: ['content', 'due_string'] },
    ],
  },

  /* ------------------------------------------------------------------ Developer */
  {
    key: 'github', name: 'GitHub', category: 'Developer', description: 'Repositories, issues and pull requests.', connector: 'http',
    settings: { baseUrl: 'https://api.github.com', allowedHosts: 'api.github.com', authMode: 'bearer', defaultHeaders: json({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'PA-Studio' }) },
    secret: { kind: 'token', label: 'Personal access token' },
    keyUrl: 'https://github.com/settings/personal-access-tokens', docsUrl: 'https://docs.github.com/en/rest',
    actions: [
      { id: 'me', title: 'Who am I', description: 'Checks the token.', method: 'GET', path: '/user', inputs: {} },
      { id: 'listIssues', title: 'List issues', description: 'Open issues of a repository.', method: 'GET', path: '/repos/{{owner}}/{{repo}}/issues', inputs: { owner: s('Owner'), repo: s('Repository') } },
      { id: 'createIssue', title: 'Create issue', description: 'A new issue.', method: 'POST', path: '/repos/{{owner}}/{{repo}}/issues', inputs: { owner: s('Owner'), repo: s('Repository'), title: s('Title'), body: s('Text', false) }, bodyFields: ['title', 'body'] },
    ],
  },
  {
    key: 'gitlab', name: 'GitLab', category: 'Developer', description: 'Projects, issues and merge requests.', connector: 'http',
    settings: { baseUrl: 'https://gitlab.com/api/v4', allowedHosts: 'gitlab.com', authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'PRIVATE-TOKEN' },
    secret: { kind: 'apiKey', label: 'Personal access token' },
    keyUrl: 'https://gitlab.com/-/user_settings/personal_access_tokens', docsUrl: 'https://docs.gitlab.com/api/rest/',
    note: 'For your own GitLab server, change the base address and allowed hosts to its name.',
    actions: [
      { id: 'me', title: 'Who am I', description: 'Checks the token.', method: 'GET', path: '/user', inputs: {} },
      { id: 'myProjects', title: 'My projects', description: 'Projects you are a member of.', method: 'GET', path: '/projects', inputs: { membership: { type: 'boolean', description: 'Only projects you belong to', required: false } }, query: ['membership'] },
    ],
  },
  {
    key: 'rest-bearer', name: 'REST API (bearer token)', category: 'Developer', description: 'Any web API that takes a bearer token.', connector: 'http',
    settings: { authMode: 'bearer' }, ownAddress: 'https://api.example.com/v1',
    secret: { kind: 'token', label: 'Token' },
    keyUrl: 'https://datatracker.ietf.org/doc/html/rfc6750', docsUrl: 'https://datatracker.ietf.org/doc/html/rfc6750',
    note: 'Type the API\'s base address. Allowed hosts default to its host.',
  },
  {
    key: 'rest-apikey', name: 'REST API (API key header)', category: 'Developer', description: 'Any web API that takes a key in a header.', connector: 'http',
    settings: { authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'X-API-Key' }, ownAddress: 'https://api.example.com/v1',
    secret: { kind: 'apiKey', label: 'API key' },
    keyUrl: 'https://swagger.io/docs/specification/v3_0/authentication/api-keys/', docsUrl: 'https://swagger.io/docs/specification/v3_0/authentication/api-keys/',
    note: 'Type the API\'s base address and the name of its key header. Allowed hosts default to its host.',
  },

  /* ------------------------------------------------------------------ CRM and stores */
  {
    key: 'hubspot', name: 'HubSpot', category: 'CRM', description: 'Contacts, companies and deals.', connector: 'http',
    settings: { baseUrl: 'https://api.hubapi.com', allowedHosts: 'api.hubapi.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'Private app access token' },
    keyUrl: 'https://developers.hubspot.com/docs/guides/apps/private-apps/overview', docsUrl: 'https://developers.hubspot.com/docs/api/crm/contacts',
    actions: [
      { id: 'listContacts', title: 'List contacts', description: 'Contacts, newest first.', method: 'GET', path: '/crm/v3/objects/contacts', inputs: { limit: { type: 'integer', description: 'At most 100', required: false } }, query: ['limit'], outputPath: 'results' },
      {
        id: 'createContact', title: 'Create contact', description: 'A new contact.', method: 'POST', path: '/crm/v3/objects/contacts',
        inputs: { email: s('Email'), firstname: s('First name'), lastname: s('Last name') },
        bodyTemplate: { properties: { email: '{{email}}', firstname: '{{firstname}}', lastname: '{{lastname}}' } },
      },
    ],
  },
  {
    key: 'zoho-crm', name: 'Zoho CRM', category: 'CRM', description: 'Leads, contacts and deals.', connector: 'http',
    settings: { baseUrl: 'https://www.zohoapis.com/crm/v7', allowedHosts: 'www.zohoapis.com, www.zohoapis.in, www.zohoapis.eu, www.zohoapis.com.au', authMode: 'none' },
    secret: { kind: 'header', label: 'Access token', header: 'Authorization', prefix: 'Zoho-oauthtoken ' },
    keyUrl: 'https://api-console.zoho.com/', docsUrl: 'https://www.zoho.com/crm/developer/docs/api/v7/',
    note: 'Zoho access tokens last one hour, and signing in with a refresh token is not supported yet, so this suits trying the API. For accounts in India use https://www.zohoapis.in/crm/v7 (Europe: .eu, Australia: .com.au).',
    actions: [{ id: 'listLeads', title: 'List leads', description: 'Leads with the fields you name.', method: 'GET', path: '/Leads', inputs: { fields: s('Comma-separated field names, for example Last_Name,Email') }, query: ['fields'], outputPath: 'data' }],
  },
  {
    key: 'shopify', name: 'Shopify', category: 'CRM', description: 'Orders, products and customers of your store.', connector: 'http',
    settings: { authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'X-Shopify-Access-Token' }, ownAddress: 'https://your-store.myshopify.com/admin/api/2026-07',
    secret: { kind: 'apiKey', label: 'Admin API access token' },
    keyUrl: 'https://help.shopify.com/en/manual/apps/app-types/custom-apps', docsUrl: 'https://shopify.dev/docs/api/admin-rest',
    note: 'Type your store\'s address with an API version Shopify still supports, in the shape shown. Allowed hosts default to your store\'s host.',
    actions: [
      { id: 'getShop', title: 'Shop', description: 'Your store\'s details.', method: 'GET', path: '/shop.json', inputs: {}, outputPath: 'shop' },
      { id: 'listOrders', title: 'List orders', description: 'Recent orders.', method: 'GET', path: '/orders.json', inputs: { status: s('open, closed, cancelled or any', false), limit: { type: 'integer', description: 'At most 250', required: false } }, query: ['status', 'limit'], outputPath: 'orders' },
    ],
  },
  {
    key: 'woocommerce', name: 'WooCommerce', category: 'CRM', description: 'Orders and products of your shop.', connector: 'http',
    settings: { authMode: 'basic' }, ownAddress: 'https://your-shop.com/wp-json/wc/v3',
    secret: { kind: 'basic', label: 'Consumer key as user name, consumer secret as password' },
    keyUrl: 'https://woocommerce.com/document/woocommerce-rest-api/', docsUrl: 'https://woocommerce.github.io/woocommerce-rest-api-docs/',
    note: 'Type your shop\'s address in the shape shown (it must use https). Type the consumer key as the user name and paste the consumer secret as the password.',
    actions: [
      { id: 'listOrders', title: 'List orders', description: 'Recent orders.', method: 'GET', path: '/orders', inputs: { status: s('For example processing', false), per_page: { type: 'integer', description: 'At most 100', required: false } }, query: ['status', 'per_page'] },
      { id: 'listProducts', title: 'List products', description: 'Products.', method: 'GET', path: '/products', inputs: { per_page: { type: 'integer', description: 'At most 100', required: false } }, query: ['per_page'] },
    ],
  },

  /* ------------------------------------------------------------------ Storage */
  {
    key: 'dropbox', name: 'Dropbox', category: 'Storage', description: 'Files and folders in Dropbox.', connector: 'http',
    settings: { baseUrl: 'https://api.dropboxapi.com/2', allowedHosts: 'api.dropboxapi.com, content.dropboxapi.com', authMode: 'bearer' },
    secret: { kind: 'token', label: 'Access token' },
    keyUrl: 'https://www.dropbox.com/developers/apps', docsUrl: 'https://www.dropbox.com/developers/documentation/http/documentation',
    note: 'Tokens made on the app page are short-lived (a few hours); signing in with a refresh token is not supported yet.',
    actions: [{ id: 'listFolder', title: 'List folder', description: 'Files in a folder.', method: 'POST', path: '/files/list_folder', inputs: { path: s('Folder path, for example /Documents') }, bodyFields: ['path'], outputPath: 'entries' }],
  },
]

/* ------------------------------------------------------------------ helpers (used by the dialog) */

export function findPreset(key: string): ConnectorPreset | undefined {
  return CONNECTOR_PRESETS.find((p) => p.key === key)
}

/** presets matching a search text (name, description, category) */
export function searchPresets(text: string, list: ConnectorPreset[] = CONNECTOR_PRESETS): ConnectorPreset[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return list
  return list.filter((p) => {
    const hay = `${p.name} ${p.description} ${p.category} ${PRESET_CATEGORIES.find((c) => c.key === p.category)?.label ?? ''} ${p.key}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

/** host patterns of a comma-separated list, lower case */
const hostList = (v: string | undefined) => (v ?? '').split(/[,\s]+/).map((h) => h.trim().toLowerCase()).filter(Boolean)
const hostMatches = (host: string, pattern: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : host === pattern)

/**
 * A key that is part of the address ("url" presets): the base address it makes, and the allowed hosts narrowed to
 * that address's host when the preset's list covers it (otherwise the preset's list stays and the server explains).
 */
export function urlFromKey(preset: ConnectorPreset, key: string): { baseUrl: string; allowedHosts: string } {
  const allowed = preset.settings.allowedHosts ?? ''
  if (preset.secret.kind !== 'url') return { baseUrl: preset.settings.baseUrl ?? '', allowedHosts: allowed }
  const baseUrl = preset.secret.template.replace('{key}', key.trim())
  try {
    const host = new URL(baseUrl).hostname.toLowerCase()
    if (hostList(allowed).some((p) => hostMatches(host, p))) return { baseUrl, allowedHosts: host }
  } catch {
    /* not an address yet */
  }
  return { baseUrl, allowedHosts: allowed }
}

/** the secret header of a "header" preset: { name: prefix + key } (nothing when the key is blank) */
export function presetSecretHeaders(preset: ConnectorPreset | null, key: string): Record<string, string> | undefined {
  if (!preset || preset.secret.kind !== 'header' || !key.trim()) return undefined
  return { [preset.secret.header]: preset.secret.prefix + key.trim() }
}

/** a ready action as the body of PUT /connections/:id/custom-actions/:action */
export function presetActionDef(a: PresetAction): Record<string, unknown> {
  const properties: Record<string, { type: string; description?: string }> = {}
  for (const [name, i] of Object.entries(a.inputs)) properties[name] = { type: i.type, ...(i.description ? { description: i.description } : {}) }
  return {
    id: a.id, title: a.title, description: a.description,
    inputs: { type: 'object', properties, required: Object.entries(a.inputs).filter(([, i]) => i.required).map(([n]) => n), additionalProperties: false },
    http: {
      method: a.method, path: a.path,
      ...(a.query?.length ? { params: a.query.map((n) => ({ name: n, in: 'query', input: n })) } : {}),
      ...(a.bodyFields?.length ? { bodyFields: a.bodyFields } : {}),
      ...(a.bodyTemplate !== undefined ? { bodyTemplate: a.bodyTemplate } : {}),
      ...(a.outputPath ? { outputPath: a.outputPath } : {}),
    },
  }
}
