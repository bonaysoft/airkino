import type { CloudLicense } from '@shared/settings'
import { describe, expect, it, vi } from 'vitest'
import { createMemorySiteSettings } from '../testing'
import { assertWithinLimit, getEditionSummary, ProRequiredError } from './editions'

const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const proLicense: CloudLicense = { id: 'lic_pro', edition: 'pro', status: 'active', entitlements: ['pro'], limits: {} }

function siteSettings(license: CloudLicense | null) {
  return createMemorySiteSettings({
    cloud_registration: {
      instanceId: 'ins_1',
      license,
      account: null,
      services: [],
      links: null,
      hostedRefusal: null,
      syncedAt: NOW,
    },
  })
}

describe('edition rules over the usage their caller passes', () => {
  it('counts what the caller passes against Community’s limit', async () => {
    const usage = { counted: vi.fn(async () => ['NAS']) }
    await expect(
      assertWithinLimit({ siteSettings: siteSettings(null) }, 'downloadNodes', usage),
    ).rejects.toBeInstanceOf(ProRequiredError)
    expect(usage.counted).toHaveBeenCalledWith('downloadNodes')
    const summary = await getEditionSummary({ siteSettings: siteSettings(null) }, usage, NOW)
    expect(summary.usage.find((item) => item.limit === 'downloadNodes')).toEqual({
      limit: 'downloadNodes',
      used: 1,
      names: ['NAS'],
      max: 1,
    })
  })

  it('does not read the usage on Pro', async () => {
    const usage = { counted: vi.fn(async () => ['NAS']) }
    await assertWithinLimit({ siteSettings: siteSettings(proLicense) }, 'downloadNodes', usage)
    expect(usage.counted).not.toHaveBeenCalled()
  })
})
