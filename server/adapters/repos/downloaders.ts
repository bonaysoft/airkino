import type { createDb } from '@server/db/client'
import { type Downloader, downloaderJoinCodes, downloaders } from '@server/db/schema'
import type {
  ConnectorHealthPatch,
  DownloaderNodeRecord,
  DownloaderRecord,
  DownloadersRepo,
} from '@server/usecases/ports'
import { type DownloaderInput, HOSTED_DOWNLOADER_KIND, type NodePublicKey } from '@shared/types'
import { and, eq, exists, gt, isNotNull, isNull, lt, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createDownloadersRepo(db: Db): DownloadersRepo {
  return {
    async list() {
      const rows = await db.select().from(downloaders).orderBy(downloaders.createdAt, downloaders.id)
      return rows.map(toRecord)
    },

    async get(id) {
      const rows = await db.select().from(downloaders).where(eq(downloaders.id, id)).limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getEnabled(id) {
      const rows = await db
        .select()
        .from(downloaders)
        .where(and(eq(downloaders.id, id), eq(downloaders.enabled, true)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async listEnabled() {
      const rows = await db
        .select()
        .from(downloaders)
        .where(eq(downloaders.enabled, true))
        .orderBy(downloaders.createdAt, downloaders.id)
      return rows.map(toRecord)
    },

    async create(input) {
      const now = new Date().toISOString()
      const row: Downloader = {
        id: crypto.randomUUID(),
        description: input.description || null,
        kind: input.kind,
        endpoint: input.endpoint,
        credentialsJson: JSON.stringify(input.credentials),
        optionsJson: JSON.stringify(input.options),
        enabled: input.enabled,
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        nodePublicKeyJson: null,
        nodeKeyThumbprint: null,
        nodeName: null,
        nodeAgentVersion: null,
        nodeJoinedAt: null,
        nodePlatform: null,
        nodeLastSeenAt: null,
        attachmentId: null,
        attachmentStatus: null,
        attachmentError: null,
        createdAt: now,
        updatedAt: now,
      }

      await db.insert(downloaders).values(row)
      return toRecord(row)
    },

    async update(id, input: DownloaderInput, expectedUpdatedAt) {
      const updatedAt = nextUpdatedAt(expectedUpdatedAt)
      const rows = await db
        .update(downloaders)
        .set({
          description: input.description || null,
          kind: input.kind,
          endpoint: input.endpoint,
          credentialsJson: JSON.stringify(input.credentials),
          optionsJson: JSON.stringify(input.options),
          enabled: input.enabled,
          updatedAt,
        })
        .where(and(eq(downloaders.id, id), eq(downloaders.updatedAt, expectedUpdatedAt)))
        .returning()

      return rows[0] ? toRecord(rows[0]) : null
    },

    async delete(id, expectedUpdatedAt) {
      const rows = await db
        .delete(downloaders)
        .where(and(eq(downloaders.id, id), eq(downloaders.updatedAt, expectedUpdatedAt)))
        .returning({ id: downloaders.id })
      return rows.length > 0
    },

    async recordNodePresence(id, presence) {
      await db
        .update(downloaders)
        .set({
          nodeLastSeenAt: presence.at,
          ...(presence.agentVersion ? { nodeAgentVersion: presence.agentVersion } : {}),
          ...(presence.platform ? { nodePlatform: presence.platform } : {}),
          healthStatus: presence.online ? 'online' : 'offline',
          healthMessage: presence.online ? 'Agent connected.' : 'No agent connected.',
          healthCheckedAt: presence.at,
        })
        .where(and(eq(downloaders.id, id), isNotNull(downloaders.nodeKeyThumbprint)))
    },

    async setHealth(id, health: ConnectorHealthPatch) {
      const rows = await db
        .update(downloaders)
        .set({
          healthStatus: health.status,
          healthMessage: health.message,
          healthCheckedAt: health.checkedAt,
        })
        .where(
          and(
            eq(downloaders.id, id),
            or(isNull(downloaders.healthCheckedAt), lt(downloaders.healthCheckedAt, health.checkedAt)),
          ),
        )
        .returning()
      if (rows[0]) return toRecord(rows[0])
      const current = await db.select().from(downloaders).where(eq(downloaders.id, id)).limit(1)
      return current[0] ? toRecord(current[0]) : null
    },

    async issueJoinCode({ id, downloaderId, codeHash, expiresAt, now }) {
      await db.batch([
        db
          .update(downloaderJoinCodes)
          .set({ revokedAt: now, updatedAt: now })
          .where(and(eq(downloaderJoinCodes.downloaderId, downloaderId), unusedCode())),
        db.insert(downloaderJoinCodes).values({
          id,
          downloaderId,
          codeHash,
          expiresAt,
          usedAt: null,
          revokedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }),
      ])
    },

    async findJoinCode(codeHash, now) {
      const rows = await db
        .select({ id: downloaderJoinCodes.id, downloaderId: downloaderJoinCodes.downloaderId })
        .from(downloaderJoinCodes)
        .where(and(eq(downloaderJoinCodes.codeHash, codeHash), usableCode(now)))
        .limit(1)
      return rows[0] ?? null
    },

    async bindNode({ joinCodeId, downloaderId, node, now }) {
      const code = and(eq(downloaderJoinCodes.id, joinCodeId), usableCode(now))
      // Both statements run in one transaction: the downloader is bound only while
      // the code is still usable, and the code is consumed with it.
      const [bound] = await db.batch([
        db
          .update(downloaders)
          .set({ ...nodeColumns(node), updatedAt: node.joinedAt })
          .where(
            and(
              eq(downloaders.id, downloaderId),
              exists(db.select({ id: downloaderJoinCodes.id }).from(downloaderJoinCodes).where(code)),
            ),
          )
          .returning(),
        db.update(downloaderJoinCodes).set({ usedAt: now, updatedAt: now }).where(code),
      ])
      return bound[0] ? toRecord(bound[0]) : null
    },

    async exchangeAgentToken({ downloaderId, expectedUpdatedAt, credentials, node }) {
      const rows = await db
        .update(downloaders)
        .set({
          credentialsJson: JSON.stringify(credentials),
          ...nodeColumns(node),
          updatedAt: nextUpdatedAt(expectedUpdatedAt),
        })
        .where(
          and(
            eq(downloaders.id, downloaderId),
            eq(downloaders.updatedAt, expectedUpdatedAt),
            isNull(downloaders.nodeKeyThumbprint),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getHosted() {
      const rows = await db.select().from(downloaders).where(eq(downloaders.kind, HOSTED_DOWNLOADER_KIND)).limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async ensureHosted({ description, now }) {
      await db
        .insert(downloaders)
        .values({
          id: crypto.randomUUID(),
          description,
          kind: HOSTED_DOWNLOADER_KIND,
          endpoint: '',
          credentialsJson: '{}',
          optionsJson: '{}',
          enabled: true,
          healthStatus: 'unknown',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
      const rows = await db.select().from(downloaders).where(eq(downloaders.kind, HOSTED_DOWNLOADER_KIND)).limit(1)
      if (!rows[0]) throw new Error('The hosted downloader was not stored.')
      return toRecord(rows[0])
    },

    async provisionHosted(id, attachment, now) {
      const rows = await db
        .update(downloaders)
        .set({
          enabled: true,
          attachmentId: attachment?.attachmentId ?? null,
          attachmentStatus: attachment?.status ?? null,
          attachmentError: attachment?.error ?? null,
          updatedAt: now,
        })
        .where(and(eq(downloaders.id, id), eq(downloaders.kind, HOSTED_DOWNLOADER_KIND)))
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async revokeHosted(id, now) {
      const hosted = and(eq(downloaders.id, id), eq(downloaders.kind, HOSTED_DOWNLOADER_KIND))
      const [revoked] = await db.batch([
        db
          .update(downloaders)
          .set({
            enabled: false,
            nodePublicKeyJson: null,
            nodeKeyThumbprint: null,
            nodeName: null,
            nodeAgentVersion: null,
            nodeJoinedAt: null,
            attachmentId: null,
            attachmentStatus: null,
            attachmentError: null,
            updatedAt: new Date(now).toISOString(),
          })
          .where(hosted)
          .returning(),
        db
          .update(downloaderJoinCodes)
          .set({ revokedAt: now, updatedAt: now })
          .where(and(eq(downloaderJoinCodes.downloaderId, id), unusedCode())),
      ])
      return revoked[0] ? toRecord(revoked[0]) : null
    },
  }
}

function nodeColumns(node: DownloaderNodeRecord) {
  return {
    nodePublicKeyJson: JSON.stringify(node.publicKey),
    nodeKeyThumbprint: node.keyThumbprint,
    nodeName: node.nodeName,
    nodeAgentVersion: node.agentVersion,
    nodePlatform: node.platform,
    nodeJoinedAt: node.joinedAt,
    nodeLastSeenAt: node.lastSeenAt,
  }
}

function unusedCode() {
  return and(
    isNull(downloaderJoinCodes.usedAt),
    isNull(downloaderJoinCodes.revokedAt),
    isNull(downloaderJoinCodes.deletedAt),
  )
}

function usableCode(now: number) {
  return and(unusedCode(), gt(downloaderJoinCodes.expiresAt, now))
}

function nextUpdatedAt(expectedUpdatedAt: string) {
  return new Date(Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1)).toISOString()
}

function toRecord(row: Downloader): DownloaderRecord {
  return {
    id: row.id,
    description: row.description,
    kind: row.kind,
    config: {
      endpoint: row.endpoint,
      credentials: JSON.parse(row.credentialsJson) as Record<string, string>,
      options: JSON.parse(row.optionsJson) as Record<string, string>,
    },
    enabled: row.enabled,
    healthStatus: row.healthStatus,
    healthMessage: row.healthMessage,
    healthCheckedAt: row.healthCheckedAt,
    node:
      row.nodePublicKeyJson && row.nodeKeyThumbprint && row.nodeJoinedAt
        ? {
            publicKey: JSON.parse(row.nodePublicKeyJson) as NodePublicKey,
            keyThumbprint: row.nodeKeyThumbprint,
            nodeName: row.nodeName,
            agentVersion: row.nodeAgentVersion,
            platform: row.nodePlatform,
            joinedAt: row.nodeJoinedAt,
            lastSeenAt: row.nodeLastSeenAt,
          }
        : null,
    attachment:
      row.attachmentId && row.attachmentStatus
        ? {
            attachmentId: row.attachmentId,
            status: row.attachmentStatus,
            ...(row.attachmentError ? { error: row.attachmentError } : {}),
          }
        : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
