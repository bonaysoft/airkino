import { describe, expect, it, vi } from 'vitest'
import { createCloudflareMailer } from './mailer'

describe('Cloudflare mailer', () => {
  it('sends the message through the Email Service binding from the configured address', async () => {
    const send = vi.fn(async () => ({ messageId: 'message-1' }))
    await createCloudflareMailer({ send } as unknown as SendEmail, 'no-reply@airkino.test').send({
      to: 'mama@example.test',
      subject: 'Reset',
      text: 'Open the link',
    })

    expect(send).toHaveBeenCalledWith({
      from: { email: 'no-reply@airkino.test', name: 'Airkino' },
      to: 'mama@example.test',
      subject: 'Reset',
      text: 'Open the link',
    })
  })

  it('fails loudly when Email Service refuses the message', async () => {
    const send = vi.fn(async () => {
      throw new Error('sender domain not verified')
    })
    await expect(
      createCloudflareMailer({ send } as unknown as SendEmail, 'a@b.test').send({
        to: 'x@y.test',
        subject: 's',
        text: 't',
      }),
    ).rejects.toThrow('sender domain not verified')
  })
})
