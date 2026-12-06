// Routing automatic downloads (ADR 0014 decision 2). A download either names its downloader or
// is automatic; an automatic one goes to the first enabled, online downloader in the order the
// administrator sets in Admin › Instance, the hosted downloader first until it is changed. One
// still waiting in the cloud's queue moves to the first other downloader in that order that is
// online; one a node claimed stays where it is.

import type { Env } from '@server/env'
import type { DownloaderOrder } from '@shared/downloader-order'
import { HOSTED_DOWNLOADER_KIND, NODE_DOWNLOADER_KINDS } from '@shared/types/acquisition'
import type { DownloaderRecord, DownloadRecord } from '../ports'
import { startDownloadTask, withdrawHostedDownload } from './agent-dispatch'
import type { Deps } from './deps'
import { listDownloaders } from './downloaders'

/** How many waiting downloads one pass moves. */
const REROUTE_BATCH = 20

/** The most downloaders an order lists. */
const MAX_DOWNLOADER_ORDER = 100

/** An order that lists a downloader twice, or too many. */
export class InvalidDownloaderOrderError extends Error {
  constructor() {
    super('The downloader order must list each downloader once, by its id.')
    this.name = 'InvalidDownloaderOrderError'
  }
}

/** Admin › Instance's downloader order: the enabled node downloaders, first choice first. */
export async function getDownloaderOrder(deps: Deps): Promise<DownloaderOrder> {
  const order = (await deps.siteSettings.get('downloader_order')) ?? []
  const [ordered, summaries] = await Promise.all([orderedDownloaders(deps, order), listDownloaders(deps)])
  const byId = new Map(summaries.map((summary) => [summary.id, summary]))
  return { items: ordered.flatMap((downloader) => byId.get(downloader.id) ?? []) }
}

/** Saves the order automatic downloads try the downloaders in, and returns it as it now stands. */
export async function setDownloaderOrder(deps: Deps, order: readonly string[], now = Date.now()) {
  if (order.length > MAX_DOWNLOADER_ORDER || new Set(order).size !== order.length) {
    throw new InvalidDownloaderOrderError()
  }
  await deps.siteSettings.set('downloader_order', [...order], now)
  return getDownloaderOrder(deps)
}

export class NoDownloaderOnlineError extends Error {
  constructor() {
    super('No Airkino downloader is online.')
    this.name = 'NoDownloaderOnlineError'
  }
}

/**
 * The enabled node downloaders in the administrator's order: the ones it lists first, as it lists
 * them, then any it does not, the hosted downloader before the others.
 */
export async function orderedDownloaders(deps: Deps, order: readonly string[]): Promise<DownloaderRecord[]> {
  const enabled = (await deps.downloadersRepo.listEnabled()).filter((downloader) =>
    NODE_DOWNLOADER_KINDS.includes(downloader.kind),
  )
  const rank = (downloader: DownloaderRecord) => {
    const listed = order.indexOf(downloader.id)
    if (listed >= 0) return listed
    return order.length + (downloader.kind === HOSTED_DOWNLOADER_KIND ? 0 : 1)
  }
  return enabled
    .map((downloader, index) => ({ downloader, index }))
    .sort((a, b) => rank(a.downloader) - rank(b.downloader) || a.index - b.index)
    .map(({ downloader }) => downloader)
}

/** The first downloader in the order whose node is connected, leaving out the ones `skip` names. */
async function firstOnline(
  deps: Deps,
  order: readonly string[],
  skip: (downloader: DownloaderRecord) => boolean = () => false,
): Promise<DownloaderRecord | null> {
  const hub = deps.downloaderHub
  if (!hub) return null
  for (const downloader of await orderedDownloaders(deps, order)) {
    if (skip(downloader)) continue
    if ((await hub.getStatus(downloader.id)).online) return downloader
  }
  return null
}

/** The downloader an automatic download goes to. */
export async function pickAutomaticDownloader(deps: Deps, order: readonly string[]): Promise<DownloaderRecord> {
  const downloader = await firstOnline(deps, order)
  if (!downloader) throw new NoDownloaderOnlineError()
  return downloader
}

/**
 * Moves the automatic downloads that wait in the cloud's queue, unclaimed, to the first other
 * downloader in the order that is online. The move is written first, so a node that claims one
 * afterwards is refused; then the cloud's task is withdrawn and the download starts where it went.
 * `only` limits the pass to one download.
 */
export async function rerouteQueuedDownloads(deps: Deps, env: Env, only?: string): Promise<DownloadRecord[]> {
  const moved: DownloadRecord[] = []
  const order = env.settings.downloaderOrder
  const hostedDownloaders = (await orderedDownloaders(deps, order)).filter(
    (downloader) => downloader.kind === HOSTED_DOWNLOADER_KIND,
  )
  for (const hosted of hostedDownloaders) {
    const waiting = (await deps.downloadsRepo.listAutoRoutedInQueue(hosted.id, REROUTE_BATCH)).filter(
      (download) => !only || download.id === only,
    )
    if (waiting.length === 0) continue
    const target = await firstOnline(deps, order, (downloader) => downloader.kind === HOSTED_DOWNLOADER_KIND)
    if (!target) return moved
    for (const download of waiting) {
      const record = await deps.downloadsRepo.update(download.userId, download.id, download.updatedAt, {
        downloaderId: target.id,
        status: 'submitting',
        stage: null,
        queueReason: null,
        error: null,
      })
      if (!record) continue
      await withdrawHostedDownload(deps, download)
      moved.push(await startMoved(deps, env, record, target))
    }
  }
  return moved
}

async function startMoved(
  deps: Deps,
  env: Env,
  record: DownloadRecord,
  downloader: DownloaderRecord,
): Promise<DownloadRecord> {
  try {
    return await startDownloadTask(deps, env, record, {
      downloader,
      ...(record.spec.stream ? { stream: record.spec.stream } : {}),
    })
  } catch (error) {
    // The reconciliation sends it again.
    const unknown = await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
      status: 'submissionUnknown',
      error: error instanceof Error ? error.message : 'The downloader did not take the task.',
    })
    await deps.downloadReconciliationQueue?.enqueue({ userId: record.userId, downloadId: record.id }, 30)
    return unknown ?? record
  }
}
