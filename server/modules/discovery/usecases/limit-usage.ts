import type { EditionUsage } from '@server/modules/platform'
import { HOSTED_DOWNLOADER_KIND } from '@shared/types'
import type { Deps } from './deps'

/**
 * What counts against Community's limits, read from the modules that own each thing counted
 * (ADR 0010): storage, acquisition, identity, notifications and subscriptions. The platform module
 * holds the limits but comes before them, so `composition.ts` passes this in as `editionUsage`.
 */
export function editionUsage(deps: Deps): EditionUsage {
  return {
    async counted(limit) {
      switch (limit) {
        case 'storages': {
          if (!deps.storagesRepo) return []
          const { items } = await deps.storagesRepo.list({ page: 1, pageSize: 100 })
          return items.map((item) => item.name)
        }
        case 'downloadNodes':
          return (await deps.downloadersRepo.list())
            .filter((item) => item.kind !== HOSTED_DOWNLOADER_KIND)
            .map((item) => item.node?.nodeName || item.description || item.kind)
        case 'members':
          return (await deps.membersRepo.list()).map((member) => member.name || member.email)
        case 'indexers':
          return (await deps.indexersRepo.list()).map((item) => item.description || item.kind)
        case 'notificationChannels':
          return deps.notificationsRepo ? (await deps.notificationsRepo.listChannels()).map((item) => item.label) : []
        case 'listLinks':
          return (await deps.subscriptionsRepo.listLive('list', 10_000)).map((item) => item.title ?? item.sourceKey)
      }
    },
  }
}
