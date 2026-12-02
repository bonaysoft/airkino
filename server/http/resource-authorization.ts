import type { AppConfig } from '@server/config'
import { catalogOperations } from './catalog-contract'

export const PROTECTED_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api'

const agentScope = {
  mediaRead: 'media:read',
  libraryRead: 'library:read',
  torrentsRead: 'torrents:read',
  downloadersRead: 'downloaders:read',
  downloadsRead: 'downloads:read',
  downloadsWrite: 'downloads:write',
  downloadsManage: 'downloads:manage',
} as const

type AgentScope = (typeof agentScope)[keyof typeof agentScope]

export const AGENT_OPERATION_POLICIES = [
  ...catalogOperations.map(([path, operationId]) => policy(operationId, 'GET', path, agentScope.mediaRead)),
  policy('listLibraryResources', 'GET', '/library/items', agentScope.libraryRead),
  policy('listLibraryStates', 'GET', '/library/states', agentScope.libraryRead),
  policy('listCalendarEntries', 'GET', '/library/calendar-entries', agentScope.libraryRead),
  policy('listMusicCollections', 'GET', '/library/music/collections', agentScope.libraryRead),
  policy('getMusicCollection', 'GET', '/library/music/collections/{id}', agentScope.libraryRead),
  policy('getFavoriteMusicCollection', 'GET', '/library/music/favorites', agentScope.libraryRead),
  policy('listTorrents', 'GET', '/torrents', agentScope.torrentsRead),
  policy('getTorrent', 'GET', '/torrents/{torrentId}', agentScope.torrentsRead),
  policy('listDownloaders', 'GET', '/downloaders', agentScope.downloadersRead),
  policy('getDownloader', 'GET', '/downloaders/{id}', agentScope.downloadersRead),
  policy('listDownloads', 'GET', '/downloads', agentScope.downloadsRead),
  policy('getDownload', 'GET', '/downloads/{downloadId}', agentScope.downloadsRead),
  policy('getDownloadSuspension', 'GET', '/downloads/{downloadId}/suspension', agentScope.downloadsRead),
  policy('getDownloadCancellation', 'GET', '/downloads/{downloadId}/cancellation', agentScope.downloadsRead),
  policy('createDownload', 'POST', '/downloads', agentScope.downloadsWrite),
  policy('deleteDownload', 'DELETE', '/downloads/{downloadId}', agentScope.downloadsManage),
  policy('createDownloadSuspension', 'PUT', '/downloads/{downloadId}/suspension', agentScope.downloadsManage),
  policy('deleteDownloadSuspension', 'DELETE', '/downloads/{downloadId}/suspension', agentScope.downloadsManage),
  policy('createDownloadCancellation', 'PUT', '/downloads/{downloadId}/cancellation', agentScope.downloadsManage),
  policy('createDownloadRetry', 'POST', '/downloads/{downloadId}/retries', agentScope.downloadsManage),
] as const

export const AGENT_SCOPES = Object.freeze(Object.values(agentScope))

export const AIRKINO_RESOURCE_NAME = 'Airkino Private Media Library'
export const AIRKINO_RESOURCE_DESCRIPTION =
  'A private media library and download desk for discovering movies, series, anime, music, and books, finding releases, and sending them to the downloaders an administrator shares with every user. Local roles and resource ownership restrict every operation.'

export function agentScopeForOperation(operationId: string): AgentScope {
  const operation = AGENT_OPERATION_POLICIES.find((candidate) => candidate.operationId === operationId)
  if (!operation) throw new Error(`Missing Agent authorization policy for ${operationId}.`)
  return operation.scope
}

export function agentScopeForRequest(method: string, path: string): AgentScope | null {
  const operation = AGENT_OPERATION_POLICIES.find(
    (candidate) => candidate.method === method && matchesPath(candidate.path, path),
  )
  return operation?.scope ?? null
}

export function protectedResourceMetadata(config: AppConfig) {
  return {
    resource: config.resourceUrl,
    ...(config.agentTokens ? { authorization_servers: [config.agentTokens.issuer] } : {}),
    scopes_supported: AGENT_SCOPES,
    bearer_methods_supported: [],
    resource_name: AIRKINO_RESOURCE_NAME,
    ...(config.agentTokens ? { dpop_signing_alg_values_supported: config.agentTokens.allowedAlgorithms } : {}),
    dpop_bound_access_tokens_required: true,
  }
}

function policy(operationId: string, method: string, path: string, scope: AgentScope) {
  return { operationId, method, path, scope }
}

function matchesPath(template: string, path: string): boolean {
  const templateSegments = template.split('/')
  const pathSegments = path.split('/')
  return (
    templateSegments.length === pathSegments.length &&
    templateSegments.every((segment, index) =>
      segment.startsWith('{') && segment.endsWith('}') ? Boolean(pathSegments[index]) : segment === pathSegments[index],
    )
  )
}
