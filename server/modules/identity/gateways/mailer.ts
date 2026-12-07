export interface MailMessage {
  to: string
  subject: string
  text: string
}

export interface Mailer {
  send(message: MailMessage): Promise<void>
}

export function createCloudflareMailer(binding: SendEmail, from: string): Mailer {
  return {
    async send(message) {
      await binding.send({
        from: { email: from, name: 'Airtrove' },
        to: message.to,
        subject: message.subject,
        text: message.text,
      })
    },
  }
}
