export interface MailMessage {
  to: string
  subject: string
  text: string
}

export interface Mailer {
  send(message: MailMessage): Promise<void>
}

/** Sends mail through Cloudflare Email Service from the address set in Admin › Instance. */
export function createCloudflareMailer(binding: SendEmail, from: string): Mailer {
  return {
    async send(message) {
      await binding.send({
        from: { email: from, name: 'Airkino' },
        to: message.to,
        subject: message.subject,
        text: message.text,
      })
    },
  }
}
