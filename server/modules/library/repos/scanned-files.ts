import { classifyFile, type Guess, parseVideoPath, readAlbumGuess, readBookGuess } from '@tftt/airfin-core'
import { isAudiobookFile, isEbookFile, scannedBookFormat } from '../domain/book-file'
import { isAudioFile } from '../domain/music-file'
import { videoScanPath } from '../domain/scan-path'
import type { ScannedFiles } from '../ports'

export const scannedFiles: ScannedFiles = {
  classify(path, root = '', directories = null) {
    const kind = classifyFile(path)
    if (kind === 'subtitle') return 'subtitle'
    if (kind === 'video') {
      return parseVideoPath(videoScanPath(path, root, directories), 'tvshows').mediaType === 'episode'
        ? 'tvshows'
        : 'movies'
    }
    if (isEbookFile(path) || isAudiobookFile(path, root, directories)) return 'books'
    if (isAudioFile(path, null)) return 'music'
    return 'other'
  },
  read(collectionType, path, root, directories = null) {
    if (collectionType === 'music') {
      return isAudioFile(path, null) ? scannedGuess(readAlbumGuess(path, root, directories)) : null
    }
    if (collectionType === 'books') {
      return scannedBookFormat(path) ? scannedGuess(readBookGuess(path, root, directories)) : null
    }
    if (classifyFile(path) !== 'video') return null
    const parsed = parseVideoPath(videoScanPath(path, root, directories), collectionType)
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

function scannedGuess({ title, creator, creatorExplicit, year, season, episode }: Guess) {
  return {
    ...(creatorExplicit ? { creatorExplicit } : {}),
    title,
    creator: creator ?? null,
    year: year ?? null,
    seasonNumber: season ?? null,
    episodeNumber: episode ?? null,
  }
}
