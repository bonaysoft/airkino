import type { DownloaderSummary } from './types/acquisition'

/**
 * Admin › Instance's downloader order (ADR 0014): the enabled node downloaders automatic downloads
 * try, first choice first. Acquisition keeps it.
 */
export interface DownloaderOrder {
  items: DownloaderSummary[]
}

/** A new downloader order: every downloader id at most once, first choice first. */
export interface DownloaderOrderChange {
  order: string[]
}
