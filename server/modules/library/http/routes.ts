// The library routes, each group its own app so `app.ts` mounts it where it registered it before:
// the public play addresses ahead of sign-in, the rest after.
import { Hono } from 'hono'
import { registerBookLibraryRoutes } from './book-library'
import { registerCollectionRoutes } from './collections'
import type { LibraryEnv } from './env'
import { registerLibraryRoutes } from './library'
import { registerMediaFileRoutes, registerPublicPlayRoutes } from './media-files'
import { registerMemberMetadataRoutes, registerMetadataRoutes } from './metadata'
import { registerMusicLibraryRoutes } from './music-library'
import { registerPlaybackRoutes } from './playback'
import { registerPlaylistRoutes } from './playlists'
import { registerSubtitleRoutes } from './subtitles'

function routesOf(register: (routes: Hono<LibraryEnv>) => void): Hono<LibraryEnv> {
  const routes = new Hono<LibraryEnv>()
  register(routes)
  return routes
}

export const publicPlayRoutes = routesOf(registerPublicPlayRoutes)
export const musicLibraryRoutes = routesOf(registerMusicLibraryRoutes)
export const bookLibraryRoutes = routesOf(registerBookLibraryRoutes)
export const libraryRoutes = routesOf(registerLibraryRoutes)
export const collectionRoutes = routesOf(registerCollectionRoutes)
export const playlistRoutes = routesOf(registerPlaylistRoutes)
export const subtitleRoutes = routesOf(registerSubtitleRoutes)
export const mediaFileRoutes = routesOf(registerMediaFileRoutes)
export const playbackRoutes = routesOf(registerPlaybackRoutes)
export const metadataSettingRoutes = routesOf(registerMetadataRoutes)
export const memberMetadataRoutes = routesOf(registerMemberMetadataRoutes)
