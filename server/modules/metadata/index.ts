// The metadata module: the outside sources an administrator sees on Admin › Metadata, AirMeta,
// and the providers read through them (ADR 0024).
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
export {
  holdMetadataCooldown,
  metadataCooldownGate,
  metadataCooldownUntil,
  noteMetadataBusy,
  whileMetadataIdle,
} from './usecases/cooldown'
export { type MusicReadDeps, readMusicAlbum, readMusicRecording } from './usecases/music-details'
export { askOnce } from './usecases/musicbrainz-busy'
export {
  getAppRuntimeConfig,
  type ReaderLanguage,
  resolveMusicLanguage,
  resolveMusicTargets,
  resolveSourceTarget,
} from './usecases/sources'
