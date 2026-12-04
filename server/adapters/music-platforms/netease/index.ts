import type { MusicPlatform, MusicPlatformSession } from '@server/usecases/ports'
import { neteaseAuth } from './auth'
import { findProfile, getReleases, listPlaylists, listTracks, searchSongs } from './library'
import { checkTrackAvailability, resolveResource } from './resource'

export { encryptEapi, encryptXeapi } from './crypto'

export const neteaseMusicPlatform: MusicPlatform = {
  id: 'netease',
  capabilities: ['profiles', 'download'],
  accountAuth: neteaseAuth,
  open(account): MusicPlatformSession {
    const cookies = account === null ? [] : parseCredentials(account)
    return {
      findProfile: (input) => findProfile(cookies, input),
      listPlaylists: (profileId) => listPlaylists(cookies, profileId),
      listTracks: (playlistId) => listTracks(cookies, playlistId),
      getReleases: (releaseIds) => getReleases(cookies, releaseIds),
      searchSongs: (query) => searchSongs(cookies, query),
      checkTrackAvailability: (trackIds) => checkTrackAvailability(cookies, trackIds),
      resolve: (input) => resolveResource(cookies, input),
    }
  },
}

function parseCredentials(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error('Netease account credentials are invalid.')
  }
  return value
}
