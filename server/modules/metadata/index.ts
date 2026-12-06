// The metadata module: the outside sources an administrator sees on Admin › Metadata, AirMeta,
// and the providers read through them (ADR 0024), with the reads other modules make of them. The
// public pages read from them (books, charts, search, sign-in backdrops) are composed in views.

export {
  buildCalendarEntries,
  calendarRangeDays,
  episodeKey,
  type MediaSchedule,
  type ScheduledTitle,
} from './domain/calendar'
export { patchStringMap } from './domain/connection-patch'
export { matchRecording, matchSourceSong, pickAlbum } from './domain/music-match'
export { metadataRoutes } from './http/sources'
export * from './ports'
export {
  ADDON_NAMES,
  addonRecords,
  addonSources,
  addonTarget,
  bangumiSource,
  enabledAddons,
  enabledAddonTarget,
  isAirMetaAvailable,
  isOn,
  type KeyedAddonId,
  type KeylessAddonId,
  METADATA_PROVIDER_SOURCES,
  servedByAirMeta,
} from './usecases/addon-state'
export { fanartTarget, listMetadataAddons, updateMetadataAddon } from './usecases/addons'
export { getBookAuthor, listBookAuthorWorks } from './usecases/book-authors'
export { bookImage, getBook, isbnKey, readBookPage, readComposedBook } from './usecases/books'
export {
  holdMetadataCooldown,
  metadataCooldownGate,
  metadataCooldownUntil,
  noteMetadataBusy,
  whileMetadataIdle,
} from './usecases/cooldown'
export { getMusicArtistPage } from './usecases/music-artist'
export { type MusicReadDeps, readMusicAlbum, readMusicRecording } from './usecases/music-details'
export { askOnce } from './usecases/musicbrainz-busy'
export {
  getAppRuntimeConfig,
  type ReaderLanguage,
  resolveMusicLanguage,
  resolveMusicTargets,
  resolveSourceTarget,
} from './usecases/sources'
