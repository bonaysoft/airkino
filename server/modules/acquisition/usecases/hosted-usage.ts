import { usagePeriod } from '@shared/editions'
import { HOSTED_DOWNLOADER_KIND } from '@shared/types/acquisition'
import type { DownloadersRepo, HostedUsageRepo } from '../ports'

export async function meterHostedTraffic(
  deps: { hostedUsageRepo?: HostedUsageRepo; downloadersRepo: Pick<DownloadersRepo, 'get'> },
  input: {
    downloaderId: string
    previous: { downloadedBytes: number; storageUploadedBytes: number }
    next: { downloadedBytes: number; storageUploadedBytes: number }
  },
  now = Date.now(),
): Promise<void> {
  if (!deps.hostedUsageRepo) return
  const downloadedBytes = Math.max(0, input.next.downloadedBytes - input.previous.downloadedBytes)
  const uploadedBytes = Math.max(0, input.next.storageUploadedBytes - input.previous.storageUploadedBytes)
  if (downloadedBytes === 0 && uploadedBytes === 0) return
  const downloader = await deps.downloadersRepo.get(input.downloaderId)
  if (downloader?.kind !== HOSTED_DOWNLOADER_KIND) return
  await deps.hostedUsageRepo.add(usagePeriod(now), { downloadedBytes, uploadedBytes, now })
}
