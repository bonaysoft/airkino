import type { MediaFileQuality } from '@shared/types/library'
import type { AvailabilityDownload, MediaFileTech, MediaVersion, TitleAvailability } from '@shared/types/views'
import { browserCanPlay } from '@/lib/playability'

/**
 * The one primary action a title page offers, decided by where the title stands for the
 * person looking (UX: "the primary action follows the title's state").
 */
export type TitleAction =
  /** In the library, and the browser can play the chosen version: the web player. */
  | { kind: 'play'; version: MediaVersion }
  /** In the library, but the browser cannot play the chosen version: an external player. */
  | { kind: 'playExternal'; version: MediaVersion }
  /** On its way, and this person may watch it while it downloads. */
  | { kind: 'playNow'; download: AvailabilityDownload; progress: number | null }
  /** On its way for someone else: shown, not playable until it is in the library. */
  | { kind: 'arriving'; progress: number | null }
  /** The person's own request waits for an administrator. */
  | { kind: 'awaitingApproval' }
  /** Approved, but no download has started: it waits for a release. */
  | { kind: 'awaitingRelease' }
  /** Not in the library and not asked for: get it (a request). */
  | { kind: 'get' }

/**
 * The version Play uses: the one the person picked, else the best the browser can play, else
 * the best there is (which then goes to an external player).
 */
export function chosenVersion(
  versions: readonly MediaVersion[],
  versionId?: string | null,
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): MediaVersion | undefined {
  return versions.find((version) => version.id === versionId) ?? versions.find(canPlay) ?? versions[0]
}

export function canPlayInBrowser(version: Pick<MediaVersion, 'tech'>): boolean {
  return browserCanPlay(version.tech)
}

export function titleAction(
  availability: TitleAvailability | undefined,
  versionId?: string | null,
  canPlay: (version: MediaVersion) => boolean = canPlayInBrowser,
): TitleAction {
  if (!availability) return { kind: 'get' }
  switch (availability.state) {
    case 'available': {
      const version = chosenVersion(availability.versions, versionId, canPlay)
      if (!version) return { kind: 'get' }
      return canPlay(version) ? { kind: 'play', version } : { kind: 'playExternal', version }
    }
    case 'downloading': {
      const playable = availability.downloads.find((download) => download.playable && download.links)
      if (playable) return { kind: 'playNow', download: playable, progress: playable.progress }
      return { kind: 'arriving', progress: availability.downloads[0]?.progress ?? null }
    }
    case 'requested': {
      const request = availability.requests[0]
      return request?.status === 'approved' ? { kind: 'awaitingRelease' } : { kind: 'awaitingApproval' }
    }
    default:
      return { kind: 'get' }
  }
}

const resolutionLabels: Record<string, string> = {
  '2160p': '4K',
  '1080p': '1080p',
  '720p': '720p',
  '480p': '480p',
  '360p': '360p',
}

const sourceLabels: Record<string, string> = {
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

/** "4K HDR": a version's resolution, with HDR when it carries it. */
export function resolutionLabel(quality: MediaFileQuality, tech?: MediaFileTech): string | null {
  const resolution = resolutionLabels[quality.resolution]
  if (!resolution) return tech?.hdr ? 'HDR' : null
  return tech?.hdr ? `${resolution} HDR` : resolution
}

/** "BluRay REMUX"-style source name, or null when the names did not say. */
export function sourceLabel(quality: MediaFileQuality): string | null {
  return sourceLabels[quality.source] ?? null
}

/** "4K HDR · REMUX": a version's quality and source as a chip names them. */
export function qualityLabel(quality: MediaFileQuality, tech?: MediaFileTech): string {
  return [resolutionLabel(quality, tech), sourceLabel(quality)].filter(Boolean).join(' · ')
}

/** IINA's URL scheme (iina/iina AppDelegate.swift, `parsePendingURL`): `iina://open?url=`. */
export function iinaUrl(address: string): string {
  return `iina://open?url=${encodeURIComponent(address)}`
}

/** A share from 0 to 1 as a whole percentage, as the play-now button shows it. */
export function percent(progress: number | null): string | null {
  if (progress === null) return null
  return `${Math.max(0, Math.min(100, Math.floor(progress * 100)))}%`
}
