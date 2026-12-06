import { describe, expect, it } from 'vitest'
import { isNotificationSecretField } from './notifications'

describe('isNotificationSecretField', () => {
  it('names the settings of a kind that are credentials', () => {
    expect(isNotificationSecretField('telegram', 'botToken')).toBe(true)
    expect(isNotificationSecretField('webhook', 'secret')).toBe(true)
  })

  it('leaves the other settings of a kind in the clear', () => {
    expect(isNotificationSecretField('telegram', 'chatId')).toBe(false)
    expect(isNotificationSecretField('email', 'email')).toBe(false)
  })
})
