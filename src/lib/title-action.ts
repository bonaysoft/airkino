import type { AvailabilityDownload, MediaFileQuality, PlayableFile, TitleAvailability } from '@shared/types'

/**
 * The one primary action a title page offers, decided by where the title stands for the
 * person looking (UX: "the primary action follows the title's state").
 */
export type TitleAction =
  /** In the library: play the chosen version in the web player. */
  | { kind: 'play'; file: PlayableFile }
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

export function titleAction(availability: TitleAvailability | undefined, fileId?: string | null): TitleAction {
  if (!availability) return { kind: 'get' }
  switch (availability.state) {
    case 'available': {
      const file = availability.files.find((item) => item.id === fileId) ?? availability.files[0]
      return file ? { kind: 'play', file } : { kind: 'get' }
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

/** "4K · REMUX": a version's quality and source as a chip names them. */
export function qualityLabel(quality: MediaFileQuality): string {
  const resolution = resolutionLabels[quality.resolution]
  const source = sourceLabels[quality.source]
  return [resolution, source].filter(Boolean).join(' · ')
}

/** A share from 0 to 1 as a whole percentage, as the play-now button shows it. */
export function percent(progress: number | null): string | null {
  if (progress === null) return null
  return `${Math.max(0, Math.min(100, Math.floor(progress * 100)))}%`
}
