import { describe, expect, it } from 'vitest'
import {
  isMemberEvent,
  maskSecret,
  maskSecrets,
  mergeChannelConfig,
  mergeEpisodes,
  NotificationConfigError,
  normalizeChannelConfig,
  renderNotification,
  splitChannelConfig,
} from './notifications'

describe('notification channel settings', () => {
  it('keeps the fields a kind uses, trimmed, and requires the rest', () => {
    expect(normalizeChannelConfig('telegram', { botToken: ' 1:ab ', chatId: '-100', url: 'https://x.test' })).toEqual({
      botToken: '1:ab',
      chatId: '-100',
    })
    expect(() => normalizeChannelConfig('telegram', { botToken: '1:ab' })).toThrow(NotificationConfigError)
    expect(normalizeChannelConfig('ntfy', { topic: 'airkino', serverUrl: '' })).toEqual({ topic: 'airkino' })
    expect(normalizeChannelConfig('webhook', { url: 'https://hooks.test/a', secret: 's' })).toEqual({
      url: 'https://hooks.test/a',
      secret: 's',
    })
  })

  it('refuses addresses that are not http(s) URLs or email addresses', () => {
    expect(() => normalizeChannelConfig('discord', { url: 'ftp://x.test' })).toThrow('url must be an http(s) URL.')
    expect(() => normalizeChannelConfig('webhook', { url: 'not a url' })).toThrow(NotificationConfigError)
    expect(() => normalizeChannelConfig('bark', { deviceKey: 'k', serverUrl: 'javascript:alert(1)' })).toThrow()
    expect(() => normalizeChannelConfig('email', { email: 'nobody' })).toThrow('email is not an email address.')
    expect(normalizeChannelConfig('email', { email: 'a@b.test' })).toEqual({ email: 'a@b.test' })
  })
})

describe('notification messages', () => {
  const film = { title: 'Dune', year: '2021' }
  const season = { title: '三体', seasonNumber: 1 }

  it('writes every event in Chinese and English', () => {
    const events = [
      'test',
      'request-pending',
      'request-completed',
      'request-rejected',
      'new-episode',
      'new-chapter',
      'novel-finished',
      'new-book',
      'new-works',
      'fulfilment-failed',
      'download-failed',
      'health',
      'scan-unidentified',
    ] as const
    for (const event of events) {
      for (const language of ['zh', 'en'] as const) {
        const message = renderNotification(event, film, language)
        expect(message.title.length).toBeGreaterThan(0)
        expect(message.text.length).toBeGreaterThan(0)
      }
    }
    expect(renderNotification('request-completed', season, 'zh').text).toBe('《三体》第 1 季已经入库，可以看了。')
    expect(renderNotification('request-completed', film, 'en').text).toBe('Dune is in the library and ready to watch.')
    expect(renderNotification('request-pending', { ...film, requester: 'Alice' }, 'zh').text).toBe(
      'Alice请求了《Dune》，等你审批。',
    )
  })

  it("names a followed author's new book and the format it is being got in [spec: books/author-follow]", () => {
    const book = { title: '三体', author: '刘慈欣' }
    expect(renderNotification('new-book', { ...book, format: 'ebook' }, 'zh')).toEqual({
      title: '关注的作者有新书',
      text: '刘慈欣出了新书《三体》，已开始获取电子书。',
    })
    expect(renderNotification('new-book', { title: 'Tales', author: 'Le Guin', format: 'audiobook' }, 'en')).toEqual({
      title: 'New book',
      text: 'Le Guin has a new book, Tales. Its audiobook is being got.',
    })
    expect(renderNotification('new-book', { title: 'X' }, 'en').text).toBe(
      'An author you follow has a new book, X. Its ebook is being got.',
    )
  })

  it('names the new works a follow found, or the season that began airing [spec: notifications/new-works]', () => {
    expect(
      renderNotification('new-works', { title: 'Radiohead', followed: 'artist', count: 2, works: ['A', 'B'] }, 'zh'),
    ).toEqual({ title: '关注的艺人有新作', text: 'Radiohead有 2 部新作：《A》、《B》。' })
    expect(
      renderNotification('new-works', { title: 'Le Guin', followed: 'author', count: 1, works: ['Tales'] }, 'en'),
    ).toEqual({ title: 'New books', text: 'Le Guin has 1 new work: Tales.' })
    expect(renderNotification('new-works', { title: '三体', followed: 'series', seasonNumber: 2 }, 'zh')).toEqual({
      title: '追的剧有新一季',
      text: '《三体》第 2 季开播了。',
    })
    expect(renderNotification('new-works', { title: 'Dune', followed: 'series', seasonNumber: 3 }, 'en').text).toBe(
      'Dune season 3 has started airing.',
    )
  })

  it("names a followed novel's new chapters, the newest one and a link to its page", () => {
    const novel = { title: '诡秘之主', link: 'https://airkino.test/novels/qidian-1010868264' }
    expect(renderNotification('new-chapter', { ...novel, count: 3, chapter: '第五章' }, 'zh')).toEqual({
      title: '追的小说更新了',
      text: '《诡秘之主》更新了 3 章，最新一章「第五章」。\nhttps://airkino.test/novels/qidian-1010868264',
    })
    expect(renderNotification('new-chapter', { ...novel, count: 1, chapter: 'Five' }, 'en').text).toBe(
      '诡秘之主 has 1 new chapter, the latest "Five".\nhttps://airkino.test/novels/qidian-1010868264',
    )
    expect(renderNotification('new-chapter', { title: 'X', count: 2 }, 'en').text).toBe('X has 2 new chapters.')
    expect(renderNotification('new-chapter', { title: 'X' }, 'zh').text).toBe('《X》更新了 1 章。')
    expect(renderNotification('novel-finished', { title: 'X', count: 2, chapter: '终章' }, 'zh').text).toBe(
      '《X》已经完本，又更新了 2 章，最新一章「终章」。之后不再提醒它的更新。',
    )
    expect(renderNotification('novel-finished', { title: 'X', count: 0 }, 'zh').text).toBe(
      '《X》已经完本。之后不再提醒它的更新。',
    )
    expect(renderNotification('novel-finished', { title: 'X', count: 1, chapter: 'End' }, 'en').text).toBe(
      'X is finished, with 1 new chapter, the latest "End". You will not be told of it again.',
    )
    expect(renderNotification('novel-finished', { title: 'X' }, 'en').text).toBe(
      'X is finished. You will not be told of it again.',
    )
  })

  it('names the reason, the episodes and the failing subject', () => {
    expect(renderNotification('request-rejected', { ...film, reason: '画质不好' }, 'zh').text).toBe(
      '《Dune》的请求被拒绝了：画质不好',
    )
    expect(renderNotification('request-rejected', film, 'en').text).toBe('Your request for Dune was declined.')
    expect(renderNotification('new-episode', { ...season, episodes: [3, 4] }, 'zh').text).toBe(
      '《三体》第 1 季 第 3、4 集已经入库。',
    )
    expect(renderNotification('new-episode', { ...season, episodes: [3] }, 'en').text).toBe(
      '三体 season 1 episode 3 arrived in the library.',
    )
    expect(renderNotification('new-episode', { ...season, episodes: [3, 5] }, 'en').text).toContain('episodes 3, 5')
    expect(renderNotification('new-episode', season, 'zh').text).toContain('的新集')
    expect(renderNotification('new-episode', season, 'en').text).toContain(': new episodes')
    expect(renderNotification('download-failed', { ...film, reason: 'no peers' }, 'en').text).toBe(
      'Dune failed to download: no peers',
    )
    expect(renderNotification('download-failed', { ...film, reason: 'no peers' }, 'zh').text).toBe(
      '《Dune》下载失败：no peers',
    )
    expect(renderNotification('health', { subject: { kind: 'storage', name: 'Drive', percent: 93 } }, 'zh')).toEqual({
      title: '存储快满了',
      text: '存储「Drive」已用 93%，快满了。',
    })
    expect(renderNotification('health', { subject: { kind: 'indexer', name: 'Knaben' } }, 'en').title).toBe(
      'Indexer unreachable',
    )
    expect(renderNotification('health', { subject: { kind: 'indexer', name: 'Knaben' } }, 'zh').title).toBe(
      '索引器连不上',
    )
    expect(renderNotification('health', { subject: { kind: 'node', name: 'NAS' } }, 'en').title).toBe('Node offline')
    expect(renderNotification('health', { subject: { kind: 'node', name: 'NAS' } }, 'zh').text).toContain('「NAS」')
    expect(renderNotification('health', { subject: { kind: 'storage', name: 'D' } }, 'en').text).toContain('90%')
    expect(renderNotification('scan-unidentified', { count: 4, path: '/films' }, 'en').text).toContain(
      'of /films found 4 file(s)',
    )
    expect(renderNotification('scan-unidentified', { count: 4, path: '/films' }, 'zh').text).toContain('有 4 个文件')
  })
})

describe('notification rules', () => {
  it('merges the episodes of a waiting new-episode notification, in order and once each', () => {
    expect(mergeEpisodes({ title: 'X', episodes: [3] }, { title: 'X', episodes: [5, 3, 4] })).toEqual({
      title: 'X',
      episodes: [3, 4, 5],
    })
  })

  it('tells member events from administrator events', () => {
    expect(isMemberEvent('request-completed')).toBe(true)
    expect(isMemberEvent('health')).toBe(false)
  })
})

describe('channel credentials', () => {
  it('splits the credentials of a kind from its plain settings', () => {
    expect(splitChannelConfig('ntfy', { topic: 't', serverUrl: 'https://n.test', token: 'tk' })).toEqual({
      plain: { topic: 't', serverUrl: 'https://n.test' },
      secrets: { token: 'tk' },
    })
    expect(splitChannelConfig('webhook', { url: 'https://h.test', secret: 's' })).toEqual({
      plain: { url: 'https://h.test' },
      secrets: { secret: 's' },
    })
    expect(splitChannelConfig('discord', { url: 'https://d.test/x' }).plain).toEqual({})
  })

  it('masks a credential to its last four characters, and a short one entirely', () => {
    expect(maskSecret('123456:ABCDEFghijkl')).toBe('••••ijkl')
    expect(maskSecret('short')).toBe('••••')
    expect(maskSecrets({ botToken: 'abcdefghijk', deviceKey: 'k' })).toEqual({
      botToken: '••••hijk',
      deviceKey: '••••',
    })
  })

  it('keeps a stored credential an update leaves empty or sends back masked', () => {
    const stored = { botToken: 'real-token', chatId: '-1' }
    expect(mergeChannelConfig('telegram', stored, { botToken: '', chatId: '-2' })).toEqual({
      botToken: 'real-token',
      chatId: '-2',
    })
    expect(mergeChannelConfig('telegram', stored, { botToken: '••••oken' })).toEqual(stored)
    expect(mergeChannelConfig('telegram', stored, { botToken: 'new', chatId: '' })).toEqual({
      botToken: 'new',
      chatId: '',
    })
  })
})
