// The acquisition routes, each group its own app so `app.ts` mounts it where it registered it
// before: the public ones ahead of sign-in, the rest after.
import { Hono } from 'hono'
import { registerDownloadStreamRoutes, registerStreamPieceRoutes } from './download-streams'
import { registerDownloadUploadRoutes } from './download-uploads'
import { registerDownloaderRoutes, registerPublicDownloaderSessionRoutes } from './downloaders'
import { registerDownloadRoutes } from './downloads'
import type { AcquisitionEnv } from './env'
import { registerIndexerRoutes } from './indexers'
import { registerInstanceSettingsRoutes } from './instance-settings'
import { registerPublicLocalDownloadRoutes } from './local-downloads'
import { registerPublicMusicDownloadRoutes } from './music-downloads'
import { registerMusicSourceRoutes } from './music-sources'
import { registerNodeTaskRoutes } from './node-tasks'
import { registerTorrentRoutes } from './torrents'

function routesOf(register: (routes: Hono<AcquisitionEnv>) => void): Hono<AcquisitionEnv> {
  const routes = new Hono<AcquisitionEnv>()
  register(routes)
  return routes
}

export const publicMusicDownloadRoutes = routesOf(registerPublicMusicDownloadRoutes)
export const publicLocalDownloadRoutes = routesOf(registerPublicLocalDownloadRoutes)
export const publicDownloaderSessionRoutes = routesOf(registerPublicDownloaderSessionRoutes)
export const downloadUploadRoutes = routesOf(registerDownloadUploadRoutes)
export const streamPieceRoutes = routesOf(registerStreamPieceRoutes)
export const indexerRoutes = routesOf(registerIndexerRoutes)
export const musicSourceRoutes = routesOf(registerMusicSourceRoutes)
export const torrentRoutes = routesOf(registerTorrentRoutes)
export const downloaderRoutes = routesOf(registerDownloaderRoutes)
export const downloadRoutes = routesOf(registerDownloadRoutes)
export const nodeTaskRoutes = routesOf(registerNodeTaskRoutes)
export const downloadStreamRoutes = routesOf(registerDownloadStreamRoutes)
export const instanceSettingsRoutes = routesOf(registerInstanceSettingsRoutes)
