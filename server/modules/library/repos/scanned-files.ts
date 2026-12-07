import { classifyFile, parseVideoPath } from '@tftt/airfin-core'
import { isAudiobookFile, isEbookFile, readBookGuess, scannedBookFormat } from '../domain/book-file'
import { isAudioFile, readAlbumGuess } from '../domain/music-file'
import { videoScanPath } from '../domain/scan-path'
import type { ScannedFiles } from '../ports'

export const scannedFiles: ScannedFiles = {
  classify(path, root = '') {
    const kind = classifyFile(path)
    if (kind === 'subtitle') return 'subtitle'
    if (kind === 'video') {
      return parseVideoPath(videoScanPath(path, root), 'tvshows').mediaType === 'episode' ? 'tvshows' : 'movies'
    }
    if (isEbookFile(path) || isAudiobookFile(path, root)) return 'books'
    if (isAudioFile(path, null)) return 'music'
    return 'other'
  },
  read(collectionType, path, root) {
    if (collectionType === 'music') return isAudioFile(path, null) ? readAlbumGuess(path, root) : null
    if (collectionType === 'books') return scannedBookFormat(path) ? readBookGuess(path, root) : null
    if (classifyFile(path) !== 'video') return null
    const parsed = parseVideoPath(videoScanPath(path, root), collectionType)
    if (parsed.mediaType === 'movie') {
      return { title: parsed.title, creator: null, year: parsed.year ?? null, seasonNumber: null, episodeNumber: null }
    }
    return {
      title: parsed.seriesTitle,
      creator: null,
      year: parsed.seriesYear ?? null,
      seasonNumber: parsed.seasonNumber,
      episodeNumber: parsed.episodeNumber,
    }
  },
}
