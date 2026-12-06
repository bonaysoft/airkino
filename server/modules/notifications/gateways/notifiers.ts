import type { Mailer } from '@server/modules/identity'
import type { NotifierGateway } from '../ports'

const TIMEOUT_MS = 10_000

/** Webhook signature headers; see `signWebhook` for how to check them. */
export const WEBHOOK_SIGNATURE_HEADER = 'X-Airkino-Signature'
export const WEBHOOK_TIMESTAMP_HEADER = 'X-Airkino-Timestamp'

/**
 * Signs a webhook body: `sha256=` and the hex HMAC-SHA256, keyed with the channel's secret, of
 * `<timestamp>.<body>`, where timestamp is the X-Airkino-Timestamp header (Unix seconds). A
 * receiver recomputes it over the raw body, compares in constant time, and rejects an old
 * timestamp to stop replays.
 */
export async function signWebhook(secret: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`))
  return `sha256=${[...new Uint8Array(mac)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

/** Sends notifications to Telegram, Bark, WeCom, email, ntfy, Discord and signed webhooks. */
export function createNotifier(mailer: Mailer | undefined): NotifierGateway {
  return {
    async send(channel, message, envelope) {
      const { config } = channel
      const text = `${message.title}\n${message.text}`
      switch (channel.kind) {
        case 'telegram': {
          const response = await post(`https://api.telegram.org/bot${config.botToken}/sendMessage`, {
            chat_id: config.chatId,
            text,
          })
          await expectOk(response, 'Telegram', async () => {
            const body = (await response.json().catch(() => null)) as { description?: string } | null
            return body?.description
          })
          return
        }
        case 'bark': {
          const server = (config.serverUrl || 'https://api.day.app').replace(/\/+$/, '')
          const response = await post(`${server}/push`, {
            device_key: config.deviceKey,
            title: message.title,
            body: message.text,
            group: 'Airkino',
          })
          await expectOk(response, 'Bark', () => readMessage(response))
          return
        }
        case 'wecom': {
          const response = await post(config.url as string, { msgtype: 'text', text: { content: text } })
          await expectOk(response, 'WeCom')
          const body = (await response.json().catch(() => null)) as { errcode?: number; errmsg?: string } | null
          if (body && body.errcode !== undefined && body.errcode !== 0) {
            throw new Error(`WeCom refused the message: ${body.errmsg ?? body.errcode}`)
          }
          return
        }
        case 'email': {
          if (!mailer)
            throw new Error('This instance has no email sender (no sender address is set in Admin › Instance).')
          await mailer.send({ to: config.email as string, subject: message.title, text: message.text })
          return
        }
        case 'ntfy': {
          const server = (config.serverUrl || 'https://ntfy.sh').replace(/\/+$/, '')
          const response = await post(
            `${server}/`,
            { topic: config.topic, title: message.title, message: message.text },
            config.token ? { authorization: `Bearer ${config.token}` } : {},
          )
          await expectOk(response, 'ntfy', () => readMessage(response))
          return
        }
        case 'discord': {
          const response = await post(config.url as string, { content: `**${message.title}**\n${message.text}` })
          await expectOk(response, 'Discord')
          return
        }
        case 'webhook': {
          const body = JSON.stringify({
            id: envelope.id,
            event: envelope.event,
            title: message.title,
            text: message.text,
            data: envelope.payload,
            sentAt: new Date(envelope.sentAt).toISOString(),
          })
          const timestamp = String(Math.floor(envelope.sentAt / 1000))
          const headers: Record<string, string> = {
            'content-type': 'application/json',
            'user-agent': 'Airkino-Webhook/1',
            'x-airkino-event': envelope.event,
            'x-airkino-delivery': envelope.id,
            [WEBHOOK_TIMESTAMP_HEADER]: timestamp,
          }
          if (config.secret) headers[WEBHOOK_SIGNATURE_HEADER] = await signWebhook(config.secret, timestamp, body)
          const response = await fetch(config.url as string, {
            method: 'POST',
            headers,
            body,
            signal: AbortSignal.timeout(TIMEOUT_MS),
          })
          await expectOk(response, 'The webhook')
          return
        }
      }
    },
  }
}

function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
}

async function expectOk(response: Response, who: string, detail?: () => Promise<string | undefined>): Promise<void> {
  if (response.ok) return
  const reason = (await detail?.().catch(() => undefined)) ?? ''
  throw new Error(`${who} answered HTTP ${response.status}${reason ? `: ${reason}` : '.'}`)
}

async function readMessage(response: Response): Promise<string | undefined> {
  const body = (await response.json().catch(() => null)) as { message?: string; error?: string } | null
  return body?.message ?? body?.error
}
