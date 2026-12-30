// Message senders for the Edge Functions. Each throws when the provider refuses, and returns the provider's message id when it gives one.
import { env } from './http.ts'

export const smsProvider = () => {
  const p = env('SMS_PROVIDER').toLowerCase()
  return p === 'msg91' || p === 'twilio' ? p : ''
}
export const emailReady = () => Boolean(env('RESEND_API_KEY') && env('EMAIL_FROM'))
export const whatsappReady = () => Boolean(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID') && env('WHATSAPP_TEMPLATE_NAME'))
export const shopName = () => env('OTP_SHOP_NAME') || 'our jewellery shop'

export async function sendEmail(to: string, subject: string, text: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('EMAIL_FROM'), to: [to], subject, text }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.message || `Email error ${res.status}`)
  return String(body?.id || '')
}

async function twilioText(phone91: string, text: string) {
  const sid = env('TWILIO_ACCOUNT_SID')
  const form = new URLSearchParams({ To: `+${phone91}`, Body: text })
  if (env('TWILIO_MESSAGING_SERVICE_SID')) form.set('MessagingServiceSid', env('TWILIO_MESSAGING_SERVICE_SID'))
  else form.set('From', env('TWILIO_FROM'))
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${sid}:${env('TWILIO_AUTH_TOKEN')}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body?.message || `Twilio error ${res.status}`)
  return String(body?.sid || '')
}

export async function sendSmsOtp(phone91: string, code: string, minutes: number) {
  if (smsProvider() === 'twilio') return twilioText(phone91, `${code} is your ${shopName()} login code. It expires in ${minutes} minutes. Do not share it.`)
  const res = await fetch(`https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(env('MSG91_TEMPLATE_ID'))}&mobile=${phone91}&otp=${code}`, {
    method: 'POST',
    headers: { authkey: env('MSG91_AUTH_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body?.type === 'error') throw new Error(body?.message || `MSG91 error ${res.status}`)
  return ''
}

/** Customer SMS types and their exact text. MSG91 sends a DLT-approved template, filled with the values in order (var1, var2, ...). */
export type SmsKind = 'credit_due' | 'credit_due_today' | 'scheme_due' | 'scheme_due_today' | 'order_ready'
export type SmsVars = { name?: string; amount?: string; invoice?: string; date?: string; plan?: string; order?: string }

const SMS_TYPES: Record<SmsKind, { templateEnv: string; values: (keyof SmsVars)[]; text: (v: SmsVars) => string }> = {
  credit_due: { templateEnv: 'MSG91_PAYMENT_REMINDER_TEMPLATE_ID', values: ['name', 'amount', 'invoice', 'date'],
    text: (v) => `Dear ${v.name}, your pending payment of ₹${v.amount} for invoice ${v.invoice} is due on ${v.date}. Kindly clear your balance. Thank you.` },
  credit_due_today: { templateEnv: 'MSG91_PAYMENT_REMINDER_TEMPLATE_ID', values: ['name', 'amount', 'invoice', 'date'],
    text: (v) => `Dear ${v.name}, your pending payment of ₹${v.amount} for invoice ${v.invoice} is due on ${v.date}. Kindly clear your balance. Thank you.` },
  scheme_due: { templateEnv: 'MSG91_INSTALLMENT_REMINDER_TEMPLATE_ID', values: ['name', 'amount', 'date', 'plan'],
    text: (v) => `Dear ${v.name}, your installment payment of ₹${v.amount} is due on ${v.date} for plan ${v.plan}. Kindly make the payment on time. Thank you.` },
  scheme_due_today: { templateEnv: 'MSG91_INSTALLMENT_REMINDER_TEMPLATE_ID', values: ['name', 'amount', 'date', 'plan'],
    text: (v) => `Dear ${v.name}, your installment payment of ₹${v.amount} is due on ${v.date} for plan ${v.plan}. Kindly make the payment on time. Thank you.` },
  order_ready: { templateEnv: 'MSG91_ORDER_READY_TEMPLATE_ID', values: ['name', 'order'],
    text: (v) => `Dear ${v.name}, your jewellery order ${v.order} is ready for collection. Thank you for choosing us!` },
}

/** The SMS types that can go out now: with MSG91, only those whose template ID is set. */
export const smsKindsReady = (): SmsKind[] => {
  const kinds = Object.keys(SMS_TYPES) as SmsKind[]
  if (smsProvider() === 'twilio') return kinds
  if (smsProvider() !== 'msg91' || !env('MSG91_AUTH_KEY')) return []
  return kinds.filter((k) => env(SMS_TYPES[k].templateEnv))
}
export const smsRemindersReady = () => smsKindsReady().length > 0

/** Template values are short single lines. */
const smsValue = (s: string | undefined) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 30)

export async function sendSmsMessage(phone91: string, kind: SmsKind, vars: SmsVars) {
  const type = SMS_TYPES[kind]
  if (!type) throw new Error(`Unknown SMS type ${kind}`)
  if (smsProvider() === 'twilio') return twilioText(phone91, type.text(vars))
  const recipient: Record<string, string> = { mobiles: phone91 }
  type.values.forEach((key, i) => { recipient[`var${i + 1}`] = smsValue(vars[key]) })
  const res = await fetch('https://control.msg91.com/api/v5/flow', {
    method: 'POST',
    headers: { authkey: env('MSG91_AUTH_KEY'), 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ template_id: env(type.templateEnv), short_url: '0', recipients: [recipient] }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok || out?.type === 'error') throw new Error(out?.message || `MSG91 error ${res.status}`)
  return String(out?.request_id || out?.message || '')
}

/** WhatsApp template values may not hold line breaks, tabs or long runs of spaces. */
const templateText = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 1000)

/** WhatsApp Cloud API. The returned id is only "accepted by WhatsApp"; delivery is reported later to whatsapp-webhook. */
export async function sendWhatsAppReminder(phone91: string, title: string, body: string) {
  const version = env('WHATSAPP_API_VERSION') || 'v23.0'
  const res = await fetch(`https://graph.facebook.com/${version}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: phone91,
      type: 'template',
      template: {
        name: env('WHATSAPP_TEMPLATE_NAME'),
        language: { code: env('WHATSAPP_TEMPLATE_LANG') || 'en' },
        components: [{ type: 'body', parameters: [{ type: 'text', text: templateText(title) }, { type: 'text', text: templateText(body) }] }],
      },
    }),
  })
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(out?.error?.message || `WhatsApp error ${res.status}`)
  return String(out?.messages?.[0]?.id || '')
}
