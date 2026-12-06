// Playing on the web, beside the play state the shelf keeps: subtitles stored next to a video come
// from the built-in Jellyfin server's catalogue, as WebVTT for the browser, with the ones Airkino
// fetched, and the member's player preference.

import { ResourceNotFoundError } from '@server/kernel/errors'
import type { ExternalSubtitle, PlayerPreferences } from '@shared/types/library'
import { FETCHED_SUBTITLE_STORAGE_ID, fetchedSubtitleLabel } from '../domain/subtitle-search'
import { canConvertToWebVtt, toWebVtt } from '../domain/subtitles'
import type { LibraryDeps } from './deps'
import { storedFilePlayback } from './library-files'

// ─── Subtitles ──────────────────────────────────────────────────────────────

/**
 * The subtitles of an indexed file the browser can show: those stored next to it, and those
 * Airkino fetched or translated for it (listed by the media server once it catalogues the file).
 */
export async function listFileSubtitles(
  deps: LibraryDeps,
  fileId: string,
  vttLink: (subtitleId: string) => string,
): Promise<ExternalSubtitle[]> {
  const file = await deps.mediaFilesRepo.get(fileId)
  if (!file) throw new ResourceNotFoundError('File not found.')
  const [catalogued, fetched] = await Promise.all([
    deps.subtitlesRepo.listForFile(file.id),
    deps.fetchedSubtitlesRepo.listForFile(file.id),
  ])
  const listed = new Set(catalogued.map((subtitle) => subtitle.id))
  return [
    ...catalogued
      .filter((subtitle) => canConvertToWebVtt(subtitle.codec))
      .map((subtitle) => ({
        id: subtitle.id,
        language: subtitle.language,
        label: subtitle.displayTitle,
        format: subtitle.codec.toLowerCase(),
        isDefault: subtitle.isDefault,
        isForced: subtitle.isForced,
        links: { vtt: vttLink(subtitle.id) },
      })),
    ...fetched
      .filter((subtitle) => !listed.has(subtitle.id))
      .map((subtitle) => ({
        id: subtitle.id,
        language: subtitle.language === 'en' ? 'eng' : 'chi',
        label: fetchedSubtitleLabel(subtitle.language, subtitle.bilingual, subtitle.origin === 'machine'),
        format: subtitle.format,
        isDefault: false,
        isForced: false,
        links: { vtt: vttLink(subtitle.id) },
      })),
  ]
}

/** A stored subtitle read from its storage and turned into WebVTT. */
export async function readSubtitleAsWebVtt(
  deps: LibraryDeps,
  credentialsSecret: string,
  subtitleId: string,
): Promise<string> {
  const subtitle = await deps.subtitlesRepo.get(subtitleId)
  if (!subtitle || subtitle.storageId === FETCHED_SUBTITLE_STORAGE_ID) {
    // Fetched subtitles keep their text in the database, under their own id.
    const fetched = await deps.fetchedSubtitlesRepo.get(subtitle?.remoteId ?? subtitleId)
    if (!fetched) throw new ResourceNotFoundError('Subtitle not found.')
    return toWebVtt(fetched.content, fetched.format)
  }
  if (!canConvertToWebVtt(subtitle.codec)) throw new ResourceNotFoundError('Subtitle not found.')
  const access = await storedFilePlayback(deps, credentialsSecret, subtitle.storageId, subtitle.remoteId)
  const response = await deps.storedFileProxy.fetch(
    access.kind === 'redirect' ? { url: access.location, headers: {} } : access.request,
    { method: 'GET' },
  )
  if (!response.ok) throw new ResourceNotFoundError('The subtitle is no longer in its storage.')
  return toWebVtt(await response.text(), subtitle.codec)
}

// ─── Player preference ──────────────────────────────────────────────────────

const DEFAULT_PREFERENCES: PlayerPreferences = { defaultPlayer: 'web' }

export async function getPlayerPreferences(deps: LibraryDeps, userId: string): Promise<PlayerPreferences> {
  const defaultPlayer = await deps.userSettings.get(userId, 'default_player')
  return defaultPlayer ? { defaultPlayer } : DEFAULT_PREFERENCES
}

export async function setPlayerPreferences(
  deps: LibraryDeps,
  userId: string,
  preferences: PlayerPreferences,
): Promise<PlayerPreferences> {
  await deps.userSettings.set(userId, 'default_player', preferences.defaultPlayer, Date.now())
  return preferences
}
