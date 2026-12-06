// The shelf's routes, each group its own app so `app.ts` mounts it beside the library's group it
// was cut from.
import { Hono } from 'hono'
import { registerBookRoutes } from './books'
import { registerCollectionRoutes } from './collections'
import type { ShelfEnv } from './env'
import { registerFavoriteSongRoutes } from './favorite-songs'
import { registerMarkRoutes } from './marks'
import { registerPlaybackRoutes } from './playback'
import { registerPlaylistRoutes } from './playlists'

function routesOf(register: (routes: Hono<ShelfEnv>) => void): Hono<ShelfEnv> {
  const routes = new Hono<ShelfEnv>()
  register(routes)
  return routes
}

export const favoriteSongRoutes = routesOf(registerFavoriteSongRoutes)
export const bookPlaceRoutes = routesOf(registerBookRoutes)
export const markRoutes = routesOf(registerMarkRoutes)
export const collectionRoutes = routesOf(registerCollectionRoutes)
export const playlistRoutes = routesOf(registerPlaylistRoutes)
export const playStateRoutes = routesOf(registerPlaybackRoutes)
