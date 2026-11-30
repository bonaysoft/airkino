import type { AgentTaskAssignment, DownloaderHubGateway, DownloaderHubStatus } from '@server/usecases/ports'

export function createDownloaderHubGateway(namespace: DurableObjectNamespace): DownloaderHubGateway {
  return {
    async getStatus(downloaderId) {
      const stub = namespace.get(namespace.idFromName(downloaderId))
      const response = await stub.fetch('https://downloader-hub.internal/status')
      if (!response.ok) {
        return { online: false, connectionCount: 0, connectedAt: null, lastSeenAt: null, agentVersion: null }
      }
      return (await response.json()) as DownloaderHubStatus
    },

    async assignTask(downloaderId, assignment: AgentTaskAssignment) {
      const stub = namespace.get(namespace.idFromName(downloaderId))
      const response = await stub.fetch('https://downloader-hub.internal/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(assignment),
      })
      if (!response.ok) {
        throw new Error(`DownloaderHub dispatch failed with HTTP ${response.status}.`)
      }
      return (await response.json()) as { delivered: boolean; queued: boolean }
    },

    async cancelTask(downloaderId, downloadId, reason) {
      const stub = namespace.get(namespace.idFromName(downloaderId))
      const response = await stub.fetch('https://downloader-hub.internal/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadId, reason }),
      })
      if (!response.ok) {
        throw new Error(`DownloaderHub cancel failed with HTTP ${response.status}.`)
      }
      return (await response.json()) as { delivered: boolean }
    },

    async abortTask(downloaderId, downloadId, reason) {
      const stub = namespace.get(namespace.idFromName(downloaderId))
      const response = await stub.fetch('https://downloader-hub.internal/abort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ downloadId, reason }),
      })
      if (!response.ok) {
        throw new Error(`DownloaderHub abort failed with HTTP ${response.status}.`)
      }
      return (await response.json()) as { delivered: boolean }
    },
  }
}
