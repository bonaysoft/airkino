import { createHmac, timingSafeEqual } from 'node:crypto'
import type { NotificationChannelRecord } from '@server/usecases/ports'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNotifier, signWebhook } from './notifiers'

afterEach(() => vi.unstubAllGlobals())

const message = { title: '请求入库了', text: '《Dune》已经入库，可以看了。' }
const envelope = {
  id: 'delivery-1',
  event: 'request-completed' as const,
  payload: { title: 'Dune' },
  sentAt: Date.UTC(2026, 11, 2, 12, 0, 0),
}

function channel(kind: NotificationChannelRecord['kind'], config: NotificationChannelRecord['config']) {
  return { kind, config }
}

function stubFetch(response: () => Response = () => new Response('{}', { status: 200 })) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return response()
    }),
  )
  return calls
}

const bodyOf = (init: RequestInit) => JSON.parse(String(init.body))

describe('notifier', () => {
  it('sends each kind in its own service format [spec: notifications/channel-kinds]', async () => {
    const calls = stubFetch()
    const mail = { send: vi.fn(async () => {}) }
    const notifier = createNotifier(mail)

    await notifier.send(channel('telegram', { botToken: '1:abc', chatId: '-100' }), message, envelope)
    await notifier.send(channel('bark', { deviceKey: 'dk' }), message, envelope)
    await notifier.send(channel('bark', { deviceKey: 'dk', serverUrl: 'https://bark.test/' }), message, envelope)
    await notifier.send(
      channel('wecom', { url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k' }),
      message,
      envelope,
    )
    await notifier.send(channel('ntfy', { topic: 'airkino', token: 'tk' }), message, envelope)
    await notifier.send(channel('discord', { url: 'https://discord.test/api/webhooks/1/x' }), message, envelope)
    await notifier.send(channel('email', { email: 'a@b.test' }), message, envelope)

    expect(calls.map((call) => call.url)).toEqual([
      'https://api.telegram.org/bot1:abc/sendMessage',
      'https://api.day.app/push',
      'https://bark.test/push',
      'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k',
      'https://ntfy.sh/',
      'https://discord.test/api/webhooks/1/x',
    ])
    expect(bodyOf(calls[0]?.init as RequestInit)).toEqual({
      chat_id: '-100',
      text: `${message.title}\n${message.text}`,
    })
    expect(bodyOf(calls[1]?.init as RequestInit)).toEqual({
      device_key: 'dk',
      title: message.title,
      body: message.text,
      group: 'Airkino',
    })
    expect(bodyOf(calls[3]?.init as RequestInit)).toEqual({
      msgtype: 'text',
      text: { content: `${message.title}\n${message.text}` },
    })
    expect(bodyOf(calls[4]?.init as RequestInit)).toEqual({
      topic: 'airkino',
      title: message.title,
      message: message.text,
    })
    expect((calls[4]?.init.headers as Record<string, string>).authorization).toBe('Bearer tk')
    expect(bodyOf(calls[5]?.init as RequestInit)).toEqual({ content: `**${message.title}**\n${message.text}` })
    expect(mail.send).toHaveBeenCalledWith({ to: 'a@b.test', subject: message.title, text: message.text })
  })

  it('reports why a service refused the message [spec: notifications/channel-kinds]', async () => {
    stubFetch(() => Response.json({ ok: false, description: 'Bad Request: chat not found' }, { status: 400 }))
    const notifier = createNotifier(undefined)
    await expect(
      notifier.send(channel('telegram', { botToken: '1:abc', chatId: '-1' }), message, envelope),
    ).rejects.toThrow('Telegram answered HTTP 400: Bad Request: chat not found')

    stubFetch(() => Response.json({ message: 'device not found' }, { status: 400 }))
    await expect(notifier.send(channel('bark', { deviceKey: 'x' }), message, envelope)).rejects.toThrow(
      'Bark answered HTTP 400: device not found',
    )

    stubFetch(() => Response.json({ errcode: 93000, errmsg: 'invalid webhook url' }))
    await expect(notifier.send(channel('wecom', { url: 'https://q.test/send' }), message, envelope)).rejects.toThrow(
      'WeCom refused the message: invalid webhook url',
    )

    stubFetch(() => new Response('', { status: 404 }))
    await expect(notifier.send(channel('discord', { url: 'https://d.test/x' }), message, envelope)).rejects.toThrow(
      'Discord answered HTTP 404.',
    )

    await expect(notifier.send(channel('email', { email: 'a@b.test' }), message, envelope)).rejects.toThrow(
      'no email sender',
    )
  })

  it('signs webhook deliveries so the receiver can verify them [spec: notifications/webhook-signed]', async () => {
    const calls = stubFetch(() => new Response(null, { status: 204 }))
    const secret = 'whsec_test'
    await createNotifier(undefined).send(
      channel('webhook', { url: 'https://hooks.test/airkino', secret }),
      message,
      envelope,
    )

    const [call] = calls
    const headers = call?.init.headers as Record<string, string>
    const body = String(call?.init.body)
    expect(JSON.parse(body)).toEqual({
      id: 'delivery-1',
      event: 'request-completed',
      title: message.title,
      text: message.text,
      data: { title: 'Dune' },
      sentAt: '2026-12-02T12:00:00.000Z',
    })
    const timestamp = headers['X-Airkino-Timestamp'] as string
    expect(timestamp).toBe(String(envelope.sentAt / 1000))
    expect(headers['x-airkino-event']).toBe('request-completed')

    // What a receiver does, with Node's own HMAC rather than the code that signed it.
    const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
    const signature = headers['X-Airkino-Signature'] as string
    expect(timingSafeEqual(Buffer.from(signature), Buffer.from(expected))).toBe(true)
    expect(await signWebhook('another-secret', timestamp, body)).not.toBe(signature)
    expect(await signWebhook(secret, timestamp, `${body} `)).not.toBe(signature)

    stubFetch(() => new Response('', { status: 500 }))
    await expect(
      createNotifier(undefined).send(channel('webhook', { url: 'https://hooks.test/a' }), message, envelope),
    ).rejects.toThrow('The webhook answered HTTP 500.')
  })
})
