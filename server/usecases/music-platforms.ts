import type { ConnectorAuthMode, ConnectorCapability } from '@shared/types'
import type { Deps } from './deps'
import type { MusicPlatform, MusicPlatformCapability } from './ports'

/** The connector capability the API reports for each platform capability. */
const CONNECTOR_CAPABILITIES: Record<MusicPlatformCapability, ConnectorCapability> = {
  profiles: 'music.playlists.read',
  download: 'music.tracks.download',
}

export function getMusicPlatform(deps: Deps, id: string): MusicPlatform {
  const platform = deps.musicPlatforms.get(id)
  if (!platform) throw new Error(`Unsupported music platform: ${id}.`)
  return platform
}

export function musicPlatformCanDownload(platform: MusicPlatform | undefined): boolean {
  return Boolean(platform?.capabilities.includes('download'))
}

/** How a music platform shows as a connector: the ways to sign in to it and what it can do. */
export function musicPlatformConnectorDefinition(platform: MusicPlatform): {
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
} {
  return {
    authModes: [...(platform.accountAuth?.modes ?? [])],
    capabilities: platform.capabilities.map((capability) => CONNECTOR_CAPABILITIES[capability]),
  }
}
