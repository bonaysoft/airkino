import { countedDownloadNodes, countedIndexers } from '@server/modules/acquisition'
import { countedMembers } from '@server/modules/identity'
import { countedNotificationChannels } from '@server/modules/notifications'
import { type EditionCounts, getEditionSummary as summarizeEdition } from '@server/modules/platform'
import { countedStorages } from '@server/modules/storage'
import { countedListLinks } from '@server/modules/subscriptions'
import { type EditionSummary, usagePeriod } from '@shared/editions'
import type { Deps } from './deps'

/**
 * Admin › Instance's edition (ADR 0010): what counts against each of Community's limits, read
 * from the module that owns it, with this month's hosted-download traffic, which acquisition
 * meters, beside the license the platform keeps.
 */
export async function getEditionSummary(deps: Deps, now = Date.now()): Promise<EditionSummary> {
  const [storages, downloadNodes, members, indexers, notificationChannels, listLinks, metered] = await Promise.all([
    countedStorages(deps),
    countedDownloadNodes(deps),
    countedMembers(deps),
    countedIndexers(deps),
    countedNotificationChannels(deps),
    countedListLinks(deps),
    deps.hostedUsageRepo?.get(usagePeriod(now)) ?? null,
  ])
  const counts: EditionCounts = { storages, downloadNodes, members, indexers, notificationChannels, listLinks }
  return summarizeEdition(deps, counts, metered, now)
}
