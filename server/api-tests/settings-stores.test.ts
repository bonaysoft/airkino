import { env } from 'cloudflare:test'
import { createDb } from '@server/db/client'
import { createUserSettings } from '@server/modules/identity/usecases/user-settings'
import { createUserSettingsRepo } from '@server/modules/identity/wiring'
import { createSecretSealer } from '@server/modules/platform/usecases/secret-sealer'
import { createSiteSettings } from '@server/modules/platform/usecases/site-settings'
import { createSiteSettingsRepo } from '@server/modules/platform/wiring'
import { NO_WEEKLY_QUOTAS } from '@shared/types/requests'
import { describe, expect, it } from 'vitest'

const SECRET = 'settings-stores-test-secret-0123456789abcdef'
const NOW = 1_700_000_000_000

const site = () =>
  createSiteSettings(
    createSiteSettingsRepo(createDb(env)),
    createSecretSealer(() => SECRET),
  )
const row = (key: string) =>
  env.DB.prepare('SELECT value, value_encrypted, created_at, updated_at, deleted_at FROM site_settings WHERE key = ?')
    .bind(key)
    .first<{ value: string | null; value_encrypted: string | null; deleted_at: number | null }>()

describe('site settings in D1', () => {
  it('keeps a plain setting as JSON and a secret one sealed, and reads both back typed', async () => {
    const settings = site()
    await settings.set('pause_limit_minutes', 45, NOW)
    await settings.set('trakt_app', { clientId: 'client', clientSecret: 'trakt-secret-value' }, NOW)
    expect(await row('pause_limit_minutes')).toMatchObject({ value: '45', value_encrypted: null })
    const sealed = await row('trakt_app')
    expect(sealed?.value).toBeNull()
    expect(sealed?.value_encrypted).toMatch(/^v1\./u)
    expect(sealed?.value_encrypted).not.toContain('trakt-secret-value')
    expect(await settings.getMany(['pause_limit_minutes', 'trakt_app', 'mail_from'])).toEqual({
      pause_limit_minutes: 45,
      trakt_app: { clientId: 'client', clientSecret: 'trakt-secret-value' },
    })
    await expect(settings.set('pause_limit_minutes', 0, NOW)).rejects.toThrow()
    expect(await settings.get('pause_limit_minutes')).toBe(45)
  })

  it('clears a setting to a tombstone that a later value revives', async () => {
    const settings = site()
    await settings.set('mail_from', 'no-reply@airkino.test', NOW)
    await settings.delete(['mail_from'], NOW + 1)
    expect(await settings.get('mail_from')).toBeNull()
    expect(await row('mail_from')).toMatchObject({ deleted_at: NOW + 1 })
    // The first value after a clear wins, as the first value of all does.
    expect(await settings.getOrInsert('mail_from', 'first@airkino.test', NOW + 2)).toBe('first@airkino.test')
    expect(await settings.getOrInsert('mail_from', 'late@airkino.test', NOW + 3)).toBe('first@airkino.test')
    expect(await row('mail_from')).toMatchObject({ deleted_at: null, created_at: NOW, updated_at: NOW + 2 })
  })

  it('raises a number and never lowers it, even after it was cleared', async () => {
    const settings = site()
    await settings.raise('metadata_busy_until', 500, NOW)
    await settings.raise('metadata_busy_until', 300, NOW)
    expect(await settings.get('metadata_busy_until')).toBe(500)
    await settings.delete(['metadata_busy_until'], NOW)
    await settings.raise('metadata_busy_until', 100, NOW)
    expect(await settings.get('metadata_busy_until')).toBe(100)
  })
})

describe('member settings in D1', () => {
  it("keeps each member's own values, lists a key across members, and clears to a tombstone", async () => {
    const settings = createUserSettings(createUserSettingsRepo(createDb(env)))
    const policy = { autoApprove: true, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 2 } }
    await env.DB.batch(
      ['settings-a', 'settings-b'].map((id) =>
        env.DB.prepare(
          "INSERT INTO users (id, name, email, role, disabled, created_at, updated_at) VALUES (?, 'M', ?, 'user', 0, ?, ?)",
        ).bind(id, `${id}@airkino.test`, NOW, NOW),
      ),
    )
    await settings.set('settings-a', 'request_policy', policy, NOW)
    await settings.set('settings-a', 'default_player', 'infuse', NOW)
    await settings.set('settings-b', 'default_player', 'vlc', NOW)
    expect(await settings.get('settings-a', 'request_policy')).toEqual(policy)
    expect(await settings.get('settings-b', 'request_policy')).toBeNull()
    const players = await settings.list('default_player')
    expect([players.get('settings-a'), players.get('settings-b')]).toEqual(['infuse', 'vlc'])

    await settings.set('settings-a', 'default_player', null, NOW + 1)
    expect(await settings.get('settings-a', 'default_player')).toBeNull()
    expect((await settings.list('default_player')).has('settings-a')).toBe(false)
    await settings.set('settings-a', 'default_player', 'iina', NOW + 2)
    expect(await settings.get('settings-a', 'default_player')).toBe('iina')
    await expect(settings.set('settings-a', 'default_player', 'quicktime' as never, NOW)).rejects.toThrow()

    // A member's settings go with the member.
    await env.DB.prepare("DELETE FROM users WHERE id = 'settings-a'").run()
    expect(await settings.get('settings-a', 'default_player')).toBeNull()
  })
})
