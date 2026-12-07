import type { DownloaderSummary } from './types/acquisition'

export interface DownloaderOrder {
  items: DownloaderSummary[]
}

export interface DownloaderOrderChange {
  order: string[]
}
