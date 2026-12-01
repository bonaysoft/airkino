// The Stremio addon's pure rules: what it declares, how it reads Stremio ids,
// which releases it offers to stream, and which file of a torrent it plays.

import { releaseSeasons } from '@shared/release-season'
import { isVideoFile } from './download-stream'
import { readEpisode } from './media-file'

export const STREMIO_ADDON_ID = 'cc.tftt.airkino'

/** The addon manifest: streams for films and series, by IMDb id. */
export function stremioManifest(version: string) {
  return {
    id: STREMIO_ADDON_ID,
    version,
    name: 'Airkino',
    description: 'Play films and series from your Airkino library, or stream a release while it downloads.',
    resources: ['stream'],
    types: ['movie', 'series'],
    idPrefixes: ['tt'],
    catalogs: [],
    behaviorHints: { configurable: false, configurationRequired: false },
  }
}

export interface StremioTitleId {
  type: 'movie' | 'series'
  imdbId: string
  season: number | null
  episode: number | null
}

/** Reads `tt0111161` (a film) or `tt0944947:1:2` (an episode of a series). */
export function parseStremioId(type: string, id: string): StremioTitleId | null {
  if (type === 'movie') {
    return /^tt\d{1,10}$/.test(id) ? { type, imdbId: id, season: null, episode: null } : null
  }
  if (type === 'series') {
    const match = /^(tt\d{1,10}):(\d{1,4}):(\d{1,5})$/.exec(id)
    if (!match) return null
    return { type, imdbId: match[1] as string, season: Number(match[2]), episode: Number(match[3]) }
  }
  return null
}

/** What indexers are searched for: the English title with its year, or the episode. */
export function releaseQuery(title: string, year: string | null, id: StremioTitleId): string {
  if (id.type === 'movie') return year ? `${title} ${year}` : title
  return `${title} S${pad(id.season ?? 0)}E${pad(id.episode ?? 0)}`
}

/**
 * Whether a release can hold the wanted film or episode: for an episode, it is
 * that episode or a pack of its season; a film's release is taken as found.
 */
export function releaseFitsTitle(releaseTitle: string, id: StremioTitleId): boolean {
  if (id.type === 'movie') return true
  const episode = readEpisode(releaseTitle)
  if (episode) return episode.seasonNumber === id.season && episode.episodeNumber === id.episode
  return releaseSeasons(releaseTitle).includes(id.season ?? -1)
}

export interface TorrentFileEntry {
  fileIdx: number
  path: string
  sizeBytes: number
}

/**
 * The file of a torrent to play: for an episode, the video file named for it
 * (or the only video file); for a film, the largest video file.
 */
export function pickStreamFile(
  files: readonly TorrentFileEntry[],
  wanted: { season: number | null; episode: number | null },
): TorrentFileEntry | null {
  const videos = files.filter((file) => isVideoFile(file.path) && !/\bsample\b/i.test(file.path))
  if (wanted.season !== null && wanted.episode !== null) {
    const named = videos.filter((file) => {
      const episode = readEpisode(file.path.split('/').pop() ?? file.path)
      return episode?.seasonNumber === wanted.season && episode.episodeNumber === wanted.episode
    })
    if (named.length > 0) return largest(named)
    return videos.length === 1 ? (videos[0] as TorrentFileEntry) : null
  }
  return videos.length > 0 ? largest(videos) : null
}

const SOURCE_LABELS: Record<string, string> = {
  remux: 'REMUX',
  bdmv: 'BDMV',
  'uhd-bluray': 'UHD BluRay',
  bluray: 'BluRay',
  dcprip: 'DCPRip',
  webdl: 'WEB-DL',
  webrip: 'WEBRip',
  hdtv: 'HDTV',
  hdrip: 'HDRip',
}

/** A short quality line, such as `1080p WEB-DL`. */
export function qualityLabel(quality: { resolution: string; source: string }): string {
  const parts = [quality.resolution === 'other' ? null : quality.resolution, SOURCE_LABELS[quality.source] ?? null]
  return parts.filter(Boolean).join(' ') || 'Unknown quality'
}

function largest(files: readonly TorrentFileEntry[]): TorrentFileEntry {
  return files.reduce((best, file) => (file.sizeBytes > best.sizeBytes ? file : best))
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}
