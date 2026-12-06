import type { createDb } from '@server/db/client'
import {
  type Downloader,
  type DownloaderNode,
  downloaderJoinCodes,
  downloaderNodes,
  downloaders,
} from '@server/db/schema'
import type {
  ConnectorHealthPatch,
  DownloaderNodeRecord,
  DownloaderRecord,
  DownloadersRepo,
} from '@server/usecases/ports'
import { type DownloaderInput, HOSTED_DOWNLOADER_KIND, type NodePublicKey } from '@shared/types'
import { and, asc, eq, exists, gt, inArray, isNull, lt, notExists, or } from 'drizzle-orm'
import { createFailureStreaks } from './failure-streaks'

type Db = ReturnType<typeof createDb>

export function createDownloadersRepo(db: Db): DownloadersRepo {
  /** The rows as records, each with its live nodes. */
  async function withNodes(rows: Downloader[]): Promise<DownloaderRecord[]> {
    if (rows.length === 0) return []
    const nodes = await db
      .select()
      .from(downloaderNodes)
      .where(
        and(
          inArray(
            downloaderNodes.downloaderId,
            rows.map((row) => row.id),
          ),
          isNull(downloaderNodes.deletedAt),
        ),
      )
      .orderBy(asc(downloaderNodes.joinedAt), asc(downloaderNodes.id))
    return rows.map((row) => toRecord(row, nodes.filter((node) => node.downloaderId === row.id).map(toNodeRecord)))
  }

  async function one(rows: Downloader[]): Promise<DownloaderRecord | null> {
    const [record] = await withNodes(rows.slice(0, 1))
    return record ?? null
  }

  async function byId(id: string) {
    return one(await db.select().from(downloaders).where(eq(downloaders.id, id)).limit(1))
  }

  return {
    ...createFailureStreaks(db, downloaders),
    async list() {
      return withNodes(await db.select().from(downloaders).orderBy(downloaders.createdAt, downloaders.id))
    },

    get: byId,

    async getEnabled(id) {
      return one(
        await db
          .select()
          .from(downloaders)
          .where(and(eq(downloaders.id, id), eq(downloaders.enabled, true)))
          .limit(1),
      )
    },

    async listEnabled() {
      return withNodes(
        await db
          .select()
          .from(downloaders)
          .where(eq(downloaders.enabled, true))
          .orderBy(downloaders.createdAt, downloaders.id),
      )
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
        failedCheckCount: 0,
        isFailureAlerted: false,
        attachmentId: null,
        attachmentStatus: null,
        attachmentError: null,
        createdAt: now,
        updatedAt: now,
      }

      await db.insert(downloaders).values(row)
      return toRecord(row, [])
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

      return one(rows)
    },

    async delete(id, expectedUpdatedAt) {
      const rows = await db
        .delete(downloaders)
        .where(and(eq(downloaders.id, id), eq(downloaders.updatedAt, expectedUpdatedAt)))
        .returning({ id: downloaders.id })
      return rows.length > 0
    },

    async recordNodePresence(id, presence) {
      const at = Date.parse(presence.at)
      const health = db
        .update(downloaders)
        .set({
          healthStatus: presence.online ? 'online' : 'offline',
          healthMessage: presence.online ? 'Agent connected.' : 'No agent connected.',
          healthCheckedAt: presence.at,
        })
        .where(and(eq(downloaders.id, id), exists(liveNodesOf(db, id))))
      if (!presence.nodeId) {
        await health
        return
      }
      await db.batch([
        db
          .update(downloaderNodes)
          .set({
            lastSeenAt: at,
            ...(presence.agentVersion ? { agentVersion: presence.agentVersion } : {}),
            ...(presence.platform ? { platform: presence.platform } : {}),
            updatedAt: at,
          })
          .where(and(eq(downloaderNodes.id, presence.nodeId), eq(downloaderNodes.downloaderId, id))),
        health,
      ])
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
      if (rows[0]) return one(rows)
      return byId(id)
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

    async bindNode({ joinCodeId, downloaderId, node, replace, now }) {
      // Consuming the code is the guard: only the join that consumed it binds its node.
      const consumed = await db
        .update(downloaderJoinCodes)
        .set({ usedAt: now, updatedAt: now })
        .where(
          and(
            eq(downloaderJoinCodes.id, joinCodeId),
            eq(downloaderJoinCodes.downloaderId, downloaderId),
            usableCode(now),
          ),
        )
        .returning({ id: downloaderJoinCodes.id })
      if (consumed.length === 0) return null
      await db.batch([
        db
          .update(downloaderNodes)
          .set({ deletedAt: now, updatedAt: now })
          .where(
            and(
              eq(downloaderNodes.downloaderId, downloaderId),
              isNull(downloaderNodes.deletedAt),
              replace ? undefined : eq(downloaderNodes.keyThumbprint, node.keyThumbprint),
            ),
          ),
        db.insert(downloaderNodes).values(nodeRow(downloaderId, node, now)),
        db.update(downloaders).set({ updatedAt: node.joinedAt }).where(eq(downloaders.id, downloaderId)),
      ])
      return byId(downloaderId)
    },

    async exchangeAgentToken({ downloaderId, expectedUpdatedAt, credentials, node }) {
      const rows = await db
        .update(downloaders)
        .set({ credentialsJson: JSON.stringify(credentials), updatedAt: nextUpdatedAt(expectedUpdatedAt) })
        .where(
          and(
            eq(downloaders.id, downloaderId),
            eq(downloaders.updatedAt, expectedUpdatedAt),
            notExists(liveNodesOf(db, downloaderId)),
          ),
        )
        .returning({ id: downloaders.id })
      if (rows.length === 0) return null
      await db.insert(downloaderNodes).values(nodeRow(downloaderId, node, Date.parse(node.joinedAt)))
      return byId(downloaderId)
    },

    async getHosted() {
      return one(await db.select().from(downloaders).where(eq(downloaders.kind, HOSTED_DOWNLOADER_KIND)).limit(1))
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
      const hosted = await one(
        await db.select().from(downloaders).where(eq(downloaders.kind, HOSTED_DOWNLOADER_KIND)).limit(1),
      )
      if (!hosted) throw new Error('The hosted downloader was not stored.')
      return hosted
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
      return one(rows)
    },

    async revokeHosted(id, now) {
      const hosted = and(eq(downloaders.id, id), eq(downloaders.kind, HOSTED_DOWNLOADER_KIND))
      const [revoked] = await db.batch([
        db
          .update(downloaders)
          .set({
            enabled: false,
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
        db
          .update(downloaderNodes)
          .set({ deletedAt: now, updatedAt: now })
          .where(
            and(
              eq(downloaderNodes.downloaderId, id),
              isNull(downloaderNodes.deletedAt),
              exists(db.select({ id: downloaders.id }).from(downloaders).where(hosted)),
            ),
          ),
      ])
      return one(revoked)
    },
  }
}

function liveNodesOf(db: Db, downloaderId: string) {
  return db
    .select({ id: downloaderNodes.id })
    .from(downloaderNodes)
    .where(and(eq(downloaderNodes.downloaderId, downloaderId), isNull(downloaderNodes.deletedAt)))
}

function nodeRow(downloaderId: string, node: DownloaderNodeRecord, now: number): DownloaderNode {
  return {
    id: node.id,
    downloaderId,
    publicKeyJson: JSON.stringify(node.publicKey),
    keyThumbprint: node.keyThumbprint,
    name: node.nodeName,
    agentVersion: node.agentVersion,
    platform: node.platform,
    joinedAt: Date.parse(node.joinedAt),
    lastSeenAt: node.lastSeenAt ? Date.parse(node.lastSeenAt) : null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }
}

function toNodeRecord(row: DownloaderNode): DownloaderNodeRecord {
  return {
    id: row.id,
    publicKey: JSON.parse(row.publicKeyJson) as NodePublicKey,
    keyThumbprint: row.keyThumbprint,
    nodeName: row.name,
    agentVersion: row.agentVersion,
    platform: row.platform,
    joinedAt: new Date(row.joinedAt).toISOString(),
    lastSeenAt: row.lastSeenAt === null ? null : new Date(row.lastSeenAt).toISOString(),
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

function toRecord(row: Downloader, nodes: DownloaderNodeRecord[]): DownloaderRecord {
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
    node: nodes.at(-1) ?? null,
    nodes,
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
