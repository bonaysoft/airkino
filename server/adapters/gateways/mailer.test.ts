import { afterEach, describe, expect, it, vi } from 'vitest'
import { createResendMailer } from './mailer'

afterEach(() => vi.unstubAllGlobals())

describe('Resend mailer', () => {
  it('posts the message to Resend with the API key and sender', async () => {
    const fetch = vi.fn(async () => Response.json({ id: 'email-1' }))
    vi.stubGlobal('fetch', fetch)

    await createResendMailer({ resendApiKey: 're_key', from: 'Airkino <a@b.test>' }).send({
      to: 'mama@example.test',
      subject: 'Reset',
      text: 'Open the link',
    })

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer re_key')
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Airkino <a@b.test>',
      to: ['mama@example.test'],
      subject: 'Reset',
      text: 'Open the link',
    })
  })

  it('fails loudly when Resend refuses the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 422 })),
    )
    await expect(
      createResendMailer({ resendApiKey: 're_key', from: 'a@b.test' }).send({
        to: 'x@y.test',
        subject: 's',
        text: 't',
      }),
    ).rejects.toThrow('HTTP 422')
  })
})
