import { classifyFile, parseVideoPath } from '@tftt/airfin-core'
import type { ScannedFiles } from '../ports'

/** What a scanned file's path says it is, as airfin-core's scanner reads Jellyfin's naming. */
export const scannedFiles: ScannedFiles = {
  classify(path) {
    const kind = classifyFile(path)
    return kind === 'video' || kind === 'subtitle' ? kind : 'other'
  },
  read(collectionType, path) {
    if (classifyFile(path) !== 'video') return null
    const parsed = parseVideoPath(path, collectionType)
    if (parsed.mediaType === 'movie') {
      return { title: parsed.title, year: parsed.year ?? null, seasonNumber: null, episodeNumber: null }
    }
    return {
      title: parsed.seriesTitle,
      year: parsed.seriesYear ?? null,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
    }
  },
}
