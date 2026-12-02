import {
  MEMBER_NOTIFICATION_EVENTS,
  type MemberNotificationEvent,
  type NotificationChannelConfig,
  type NotificationChannelKind,
  type NotificationEvent,
  type NotificationLanguage,
} from '@shared/types'

/** New episodes of one season are gathered for this long and sent as one message. */
export const NEW_EPISODE_WINDOW_MS = 60 * 60 * 1000

/** A health check must fail this many times in a row before anyone is told. */
export const HEALTH_FAILURE_THRESHOLD = 3

/** A storage counts as nearly full from this share of its quota on. */
export const STORAGE_NEARLY_FULL_RATIO = 0.9

/** The events an administrator's channel gets when it is added. */
export const DEFAULT_CHANNEL_EVENTS: readonly NotificationEvent[] = [
  'request-pending',
  'fulfilment-failed',
  'download-failed',
  'health',
  'scan-unidentified',
]

/** The events the requester's own channel gets until an administrator changes the matrix. */
export const DEFAULT_REQUESTER_EVENTS: readonly MemberNotificationEvent[] = [
  'request-completed',
  'request-rejected',
  'new-episode',
]

export function isMemberEvent(event: NotificationEvent): event is MemberNotificationEvent {
  return (MEMBER_NOTIFICATION_EVENTS as readonly string[]).includes(event)
}

/** What a notification is about; each event uses the fields it needs. */
export interface NotificationPayload {
  title?: string
  year?: string | null
  seasonNumber?: number | null
  /** new-episode: the episode numbers that arrived, in order. */
  episodes?: number[]
  requester?: string
  reason?: string | null
  /** health: what failed. */
  subject?: { kind: 'node' | 'storage' | 'indexer'; name: string; percent?: number }
  /** scan-unidentified: how many files, and where. */
  count?: number
  path?: string
}

export class NotificationConfigError extends Error {}

const REQUIRED: Record<NotificationChannelKind, (keyof NotificationChannelConfig)[]> = {
  telegram: ['botToken', 'chatId'],
  bark: ['deviceKey'],
  wecom: ['url'],
  email: ['email'],
  ntfy: ['topic'],
  discord: ['url'],
  webhook: ['url'],
}

const ALLOWED: Record<NotificationChannelKind, (keyof NotificationChannelConfig)[]> = {
  telegram: ['botToken', 'chatId'],
  bark: ['serverUrl', 'deviceKey'],
  wecom: ['url'],
  email: ['email'],
  ntfy: ['serverUrl', 'topic', 'token'],
  discord: ['url'],
  webhook: ['url', 'secret'],
}

const URL_FIELDS = new Set<keyof NotificationChannelConfig>(['url', 'serverUrl'])
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Keeps only the fields a kind uses, trimmed, and checks the required ones are there and that
 * addresses are http(s) URLs or an email address.
 */
export function normalizeChannelConfig(
  kind: NotificationChannelKind,
  config: NotificationChannelConfig,
): NotificationChannelConfig {
  const result: NotificationChannelConfig = {}
  for (const field of ALLOWED[kind]) {
    const value = config[field]?.trim()
    if (value) result[field] = value
  }
  for (const field of REQUIRED[kind]) {
    if (!result[field]) throw new NotificationConfigError(`${field} is required for a ${kind} channel.`)
  }
  for (const field of URL_FIELDS) {
    const value = result[field]
    if (value && !isHttpUrl(value)) throw new NotificationConfigError(`${field} must be an http(s) URL.`)
  }
  if (result.email && !EMAIL.test(result.email)) throw new NotificationConfigError('email is not an email address.')
  return result
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

/** Adds the episodes of a later new-episode notification to one still waiting to be sent. */
export function mergeEpisodes(waiting: NotificationPayload, next: NotificationPayload): NotificationPayload {
  const episodes = [...new Set([...(waiting.episodes ?? []), ...(next.episodes ?? [])])].sort((a, b) => a - b)
  return { ...waiting, episodes }
}

export interface NotificationMessage {
  title: string
  text: string
}

type Event = NotificationEvent | 'test'

/** The message a channel sends for an event, in the channel's language. */
export function renderNotification(
  event: Event,
  payload: NotificationPayload,
  language: NotificationLanguage,
): NotificationMessage {
  return language === 'zh' ? renderZh(event, payload) : renderEn(event, payload)
}

function renderZh(event: Event, payload: NotificationPayload): NotificationMessage {
  const name = zhTitle(payload)
  switch (event) {
    case 'test':
      return { title: 'Airkino 测试通知', text: '这条渠道可以正常收到 Airkino 的通知。' }
    case 'request-pending':
      return { title: '有新请求', text: `${payload.requester ?? '有人'}请求了${name}，等你审批。` }
    case 'request-completed':
      return { title: '请求入库了', text: `${name}已经入库，可以看了。` }
    case 'request-rejected':
      return {
        title: '请求被拒绝',
        text: `${name}的请求被拒绝了${payload.reason ? `：${payload.reason}` : '。'}`,
      }
    case 'new-episode':
      return { title: '追的剧有新集', text: `${name}${zhEpisodes(payload.episodes)}已经入库。` }
    case 'fulfilment-failed':
      return { title: '自动获取失败', text: `${name}没有自动找到能用的资源，需要你手动挑一个。` }
    case 'download-failed':
      return { title: '下载失败', text: `${name}下载失败${payload.reason ? `：${payload.reason}` : '。'}` }
    case 'health':
      return { title: zhHealthTitle(payload.subject), text: zhHealthText(payload.subject) }
    case 'scan-unidentified':
      return {
        title: '扫描有未识别的文件',
        text: `扫描${payload.path ? ` ${payload.path} ` : ''}有 ${payload.count ?? 0} 个文件没认出来，去扫描结果里手动匹配。`,
      }
  }
}

function zhTitle(payload: NotificationPayload): string {
  const base = `《${payload.title ?? '未知'}》`
  return payload.seasonNumber != null ? `${base}第 ${payload.seasonNumber} 季` : base
}

function zhEpisodes(episodes: number[] | undefined): string {
  if (!episodes?.length) return '的新集'
  return ` 第 ${episodes.join('、')} 集`
}

function zhHealthTitle(subject: NotificationPayload['subject']): string {
  if (subject?.kind === 'storage') return '存储快满了'
  if (subject?.kind === 'indexer') return '索引器连不上'
  return '节点离线'
}

function zhHealthText(subject: NotificationPayload['subject']): string {
  const name = subject?.name ?? ''
  if (subject?.kind === 'storage') return `存储「${name}」已用 ${subject.percent ?? 90}%，快满了。`
  if (subject?.kind === 'indexer') return `索引器「${name}」连续 ${HEALTH_FAILURE_THRESHOLD} 次连不上。`
  return `节点「${name}」连续 ${HEALTH_FAILURE_THRESHOLD} 次检查都不在线，新任务会交给其他节点。`
}

function renderEn(event: Event, payload: NotificationPayload): NotificationMessage {
  const name = enTitle(payload)
  switch (event) {
    case 'test':
      return { title: 'Airkino test notification', text: 'This channel receives notifications from Airkino.' }
    case 'request-pending':
      return {
        title: 'New request',
        text: `${payload.requester ?? 'Someone'} requested ${name}. It needs your approval.`,
      }
    case 'request-completed':
      return { title: 'Request ready', text: `${name} is in the library and ready to watch.` }
    case 'request-rejected':
      return {
        title: 'Request declined',
        text: `Your request for ${name} was declined${payload.reason ? `: ${payload.reason}` : '.'}`,
      }
    case 'new-episode':
      return { title: 'New episodes', text: `${name}${enEpisodes(payload.episodes)} arrived in the library.` }
    case 'fulfilment-failed':
      return { title: 'Automatic fetch failed', text: `No usable release was found for ${name}. Pick one by hand.` }
    case 'download-failed':
      return {
        title: 'Download failed',
        text: `${name} failed to download${payload.reason ? `: ${payload.reason}` : '.'}`,
      }
    case 'health':
      return enHealth(payload.subject)
    case 'scan-unidentified':
      return {
        title: 'Unidentified files in a scan',
        text: `The scan${payload.path ? ` of ${payload.path}` : ''} found ${payload.count ?? 0} file(s) it could not identify. Match them in the scan's results.`,
      }
  }
}

function enTitle(payload: NotificationPayload): string {
  const base = payload.title ?? 'Unknown title'
  return payload.seasonNumber != null ? `${base} season ${payload.seasonNumber}` : base
}

function enEpisodes(episodes: number[] | undefined): string {
  if (!episodes?.length) return ': new episodes'
  return episodes.length === 1 ? ` episode ${episodes[0]}` : ` episodes ${episodes.join(', ')}`
}

function enHealth(subject: NotificationPayload['subject']): NotificationMessage {
  const name = subject?.name ?? ''
  if (subject?.kind === 'storage') {
    return { title: 'Storage nearly full', text: `Storage "${name}" is ${subject.percent ?? 90}% full.` }
  }
  if (subject?.kind === 'indexer') {
    return {
      title: 'Indexer unreachable',
      text: `Indexer "${name}" failed ${HEALTH_FAILURE_THRESHOLD} checks in a row.`,
    }
  }
  return {
    title: 'Node offline',
    text: `Node "${name}" was offline for ${HEALTH_FAILURE_THRESHOLD} checks in a row. New tasks go to other nodes.`,
  }
}
