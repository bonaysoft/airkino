import { classifyFile, parseVideoPath } from '@tftt/airfin-core'
import { readBookGuess, scannedBookFormat } from '../domain/book-file'
import { isAudioFile, readAlbumGuess } from '../domain/music-file'
import type { ScannedFiles } from '../ports'

export const scannedFiles: ScannedFiles = {
  classify(collectionType, path) {
    if (collectionType === 'music') return isAudioFile(path, null) ? 'media' : 'other'
    if (collectionType === 'books') return scannedBookFormat(path) ? 'media' : 'other'
    const kind = classifyFile(path)
    return kind === 'video' ? 'media' : kind === 'subtitle' ? 'subtitle' : 'other'
  },
  read(collectionType, path, root) {
    if (collectionType === 'music') return isAudioFile(path, null) ? readAlbumGuess(path, root) : null
    if (collectionType === 'books') return scannedBookFormat(path) ? readBookGuess(path, root) : null
    if (classifyFile(path) !== 'video') return null
    const parsed = parseVideoPath(path, collectionType)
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
