import type { ConnectorAuthMode, ConnectorCapability } from '@shared/types/acquisition'
import type { MusicPlatform, MusicPlatformCapability } from '../ports'
import type { Deps } from './deps'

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

export function musicPlatformConnectorDefinition(platform: MusicPlatform): {
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
} {
  return {
    authModes: platform.capabilities.includes('profiles') ? ['profile'] : [],
    capabilities: platform.capabilities.map((capability) => CONNECTOR_CAPABILITIES[capability]),
  }
}
