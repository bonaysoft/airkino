import type { DownloaderJoinCode } from '@shared/types/acquisition'

/** The download node's image (downloader/docker-compose.yml). */
export const NODE_IMAGE = 'ghcr.io/bonaysoft/airkino-agent:latest'
const CONTAINER = 'airkino-downloader'
const VOLUME = 'airkino-downloader-data'

/** The ways Add node offers to run a node (admin-nodes.html `?join=1`). */
export const NODE_INSTALL_METHODS = ['docker', 'compose', 'synology', 'binary'] as const
export type NodeInstallMethod = (typeof NODE_INSTALL_METHODS)[number]

/** The join token a node takes: `<instanceUrl>#<joinCode>`. */
export function buildJoinToken(joinCode: DownloaderJoinCode): string {
  return `${joinCode.instanceUrl}#${joinCode.joinCode}`
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** The command, or compose file, that starts a node joining with the token. */
export function buildNodeInstallCommand(method: NodeInstallMethod, joinToken: string): string {
  switch (method) {
    case 'docker':
      return buildNodeDockerRunCommand(joinToken)
    case 'compose':
    case 'synology':
      return [
        'services:',
        `  ${CONTAINER}:`,
        `    image: ${NODE_IMAGE}`,
        `    container_name: ${CONTAINER}`,
        '    restart: unless-stopped',
        '    environment:',
        `      AIRKINO_JOIN: ${shellQuote(joinToken)}`,
        '    volumes:',
        `      - ${VOLUME}:/data`,
        'volumes:',
        `  ${VOLUME}:`,
      ].join('\n')
    case 'binary':
      return `AIRKINO_JOIN=${shellQuote(joinToken)} ./airkino-downloader`
  }
}

export function buildNodeDockerRunCommand(joinToken: string): string {
  return [
    'docker run -d \\',
    `  --name ${CONTAINER} \\`,
    '  --restart unless-stopped \\',
    `  -e AIRKINO_JOIN=${shellQuote(joinToken)} \\`,
    `  -v ${VOLUME}:/data \\`,
    `  ${NODE_IMAGE}`,
  ].join('\n')
}

/** Updates a node started by Add node to the latest image; its key stays in the volume, so it need not join again. */
export function buildNodeUpdateCommand(): string {
  return [
    '# Docker Compose / 群晖',
    'docker compose pull && docker compose up -d',
    '# docker run',
    `docker pull ${NODE_IMAGE} && docker rm -f ${CONTAINER} && \\`,
    `  docker run -d --name ${CONTAINER} --restart unless-stopped -v ${VOLUME}:/data ${NODE_IMAGE}`,
  ].join('\n')
}

/** Compares two `x.y.z` agent versions; a missing part counts as 0. */
export function compareVersions(a: string, b: string): number {
  const parts = (value: string) =>
    value
      .replace(/^v/u, '')
      .split(/[.-]/u)
      .map((part) => Number.parseInt(part, 10) || 0)
  const left = parts(a)
  const right = parts(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}
