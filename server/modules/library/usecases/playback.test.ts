import { ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { describe, expect, it, vi } from 'vitest'
import type { SubtitleRecord } from '../ports'
import type { LibraryDeps as Deps } from './deps'
import { getPlayerPreferences, listFileSubtitles, readSubtitleAsWebVtt, setPlayerPreferences } from './playback'

const storedFilePlayback = vi.hoisted(() => vi.fn())
vi.mock('./library-files', () => ({ storedFilePlayback }))

describe('stored subtitles', () => {
  const subtitle: SubtitleRecord = {
    id: 'sub-1',
    storageId: 'storage-1',
    remoteId: 'library/Dune.zh.srt',
    fileName: 'Dune.zh.srt',
    language: 'zh',
    displayTitle: '简体中文',
    codec: 'SRT',
    isDefault: true,
    isForced: false,
  }

  it('lists the subtitles stored next to a file that a browser can show', async () => {
    const deps = {
      mediaFilesRepo: { get: async () => ({ id: 'file-1', storageId: 'storage-1', objectKey: 'library/Dune.mkv' }) },
      subtitlesRepo: {
        listForFile: vi.fn(async () => [subtitle, { ...subtitle, id: 'sub-2', codec: 'pgssub' }]),
      },
      fetchedSubtitlesRepo: { listForFile: async () => [] },
    } as never as Deps

    await expect(listFileSubtitles(deps, 'file-1', (id) => `/api/subtitles/${id}/vtt`)).resolves.toEqual([
      {
        id: 'sub-1',
        language: 'zh',
        label: '简体中文',
        format: 'srt',
        isDefault: true,
        isForced: false,
        links: { vtt: '/api/subtitles/sub-1/vtt' },
      },
    ])
    expect(deps.subtitlesRepo.listForFile).toHaveBeenCalledWith('file-1')
    await expect(
      listFileSubtitles({ mediaFilesRepo: { get: async () => null } } as never as Deps, 'missing', String),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('lists the subtitles Airtrove fetched, before and after the media server catalogues the file [spec: subtitles/fetched-for-new-films]', async () => {
    const fetched = {
      id: 'fetched-1',
      mediaFileId: 'file-1',
      language: 'zh-Hans' as const,
      bilingual: true,
      origin: 'assrt' as const,
      sourceRef: '1',
      releaseName: null,
      format: 'ass' as const,
      syncScale: null,
      syncOffsetMs: null,
      createdAt: 1,
    }
    const machine = {
      ...fetched,
      id: 'fetched-2',
      bilingual: false,
      origin: 'machine' as const,
      format: 'srt' as const,
    }
    const linked = { ...subtitle, id: 'fetched-1', storageId: 'fetched-subtitles', remoteId: 'fetched-1', codec: 'ass' }
    const deps = (catalogued: SubtitleRecord[]) =>
      ({
        mediaFilesRepo: { get: async () => ({ id: 'file-1', storageId: 'storage-1', objectKey: 'library/Dune.mkv' }) },
        subtitlesRepo: { listForFile: async () => catalogued },
        fetchedSubtitlesRepo: { listForFile: async () => [fetched, machine] },
      }) as never as Deps

    const before = await listFileSubtitles(deps([]), 'file-1', (id) => `/vtt/${id}`)
    expect(before.map((item) => [item.id, item.language, item.label])).toEqual([
      ['fetched-1', 'chi', '简体中文 / English'],
      ['fetched-2', 'chi', '简体中文（机翻）'],
    ])
    const after = await listFileSubtitles(deps([linked]), 'file-1', (id) => `/vtt/${id}`)
    expect(after.map((item) => item.id)).toEqual(['fetched-1', 'fetched-2'])
  })

  it('reads a fetched subtitle from the database as WebVTT [spec: subtitles/fetched-for-new-films]', async () => {
    const record = { id: 'fetched-1', format: 'srt', content: '1\n00:00:01,000 --> 00:00:02,000\n你好\n' }
    const deps = (catalogued: SubtitleRecord | null) =>
      ({
        subtitlesRepo: { get: async () => catalogued },
        fetchedSubtitlesRepo: { get: async (id: string) => (id === 'fetched-1' ? record : null) },
      }) as never as Deps
    const linked = { ...subtitle, id: 'fetched-1', storageId: 'fetched-subtitles', remoteId: 'fetched-1' }
    await expect(readSubtitleAsWebVtt(deps(linked), 'secret', 'fetched-1')).resolves.toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n你好\n',
    )
    await expect(readSubtitleAsWebVtt(deps(null), 'secret', 'fetched-1')).resolves.toContain('你好')
    await expect(readSubtitleAsWebVtt(deps(null), 'secret', 'other')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('reads a subtitle from its storage as WebVTT', async () => {
    const fetched: string[] = []
    const deps = (stored: Response) =>
      ({
        subtitlesRepo: { get: async (id: string) => (id === 'sub-1' ? subtitle : null) },
        fetchedSubtitlesRepo: { get: async () => null },
        storedFileProxy: {
          fetch: async (request: { url: string }) => {
            fetched.push(request.url)
            return stored
          },
        },
      }) as never as Deps

    storedFilePlayback
      .mockResolvedValueOnce({ kind: 'redirect', location: 'https://s3.test/Dune.zh.srt' })
      .mockResolvedValueOnce({ kind: 'proxy', request: { url: 'https://drive.test/sub', headers: {} } })
    await expect(
      readSubtitleAsWebVtt(deps(new Response('1\n00:00:01,000 --> 00:00:02,000\nHi\n')), 'secret', 'sub-1'),
    ).resolves.toBe('WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\nHi\n')
    await expect(
      readSubtitleAsWebVtt(deps(new Response('gone', { status: 404 })), 'secret', 'sub-1'),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
    expect(fetched).toEqual(['https://s3.test/Dune.zh.srt', 'https://drive.test/sub'])
    await expect(readSubtitleAsWebVtt(deps(new Response('')), 'secret', 'nope')).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
  })

  it('reads a subtitle in the encoding it was saved in [spec: subtitles/encoded-text]', async () => {
    const deps = (bytes: Uint8Array<ArrayBuffer>) =>
      ({
        subtitlesRepo: { get: async (id: string) => (id === 'sub-1' ? subtitle : null) },
        fetchedSubtitlesRepo: { get: async () => null },
        storedFileProxy: { fetch: async () => new Response(bytes) },
      }) as never as Deps
    const timing = new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\n')

    storedFilePlayback.mockResolvedValue({ kind: 'redirect', location: 'https://s3.test/Dune.zh.srt' })
    const gb18030 = Uint8Array.from([...timing, 0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7, 0x0a])
    await expect(readSubtitleAsWebVtt(deps(gb18030), 'secret', 'sub-1')).resolves.toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n你好，世界\n',
    )

    const utf16 = Uint8Array.from([0xff, 0xfe, ...utf16Le('1\n00:00:01,000 --> 00:00:02,000\n你好，世界\n')])
    await expect(readSubtitleAsWebVtt(deps(utf16), 'secret', 'sub-1')).resolves.toBe(
      'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n你好，世界\n',
    )
  })
})

function utf16Le(text: string): number[] {
  const bytes: number[] = []
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    bytes.push(code & 0xff, code >> 8)
  }
  return bytes
}

describe('player preference', () => {
  it('defaults to the web player and remembers a choice per person', async () => {
    const deps = { userSettings: createMemoryUserSettings() } as never as Deps

    await expect(getPlayerPreferences(deps, 'user-1')).resolves.toEqual({ defaultPlayer: 'web' })
    await expect(setPlayerPreferences(deps, 'user-1', { defaultPlayer: 'infuse' })).resolves.toEqual({
      defaultPlayer: 'infuse',
    })
    await expect(getPlayerPreferences(deps, 'user-1')).resolves.toEqual({ defaultPlayer: 'infuse' })
    await expect(getPlayerPreferences(deps, 'user-2')).resolves.toEqual({ defaultPlayer: 'web' })
  })
})
