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

describe('edition rules over the counts their caller passes', () => {
  it('counts what the caller passes against Community’s limit', async () => {
    const count = vi.fn(async () => 1)
    await expect(
      assertWithinLimit({ siteSettings: siteSettings(null) }, 'downloadNodes', count),
    ).rejects.toBeInstanceOf(ProRequiredError)
    expect(count).toHaveBeenCalled()
    const counts = {
      storages: [],
      downloadNodes: ['NAS'],
      members: [],
      indexers: [],
      notificationChannels: [],
      listLinks: [],
    }
    const summary = await getEditionSummary({ siteSettings: siteSettings(null) }, counts, null, NOW)
    expect(summary.usage.find((item) => item.limit === 'downloadNodes')).toEqual({
      limit: 'downloadNodes',
      used: 1,
      names: ['NAS'],
      max: 1,
    })
    expect(summary.hostedDownload).toMatchObject({ downloadedBytes: 0, uploadedBytes: 0, usedBytes: 0 })
  })

  it('does not read the count on Pro', async () => {
    const count = vi.fn(async () => 1)
    await assertWithinLimit({ siteSettings: siteSettings(proLicense) }, 'downloadNodes', count)
    expect(count).not.toHaveBeenCalled()
  })
})
