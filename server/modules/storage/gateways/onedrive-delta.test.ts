import { describe, expect, it } from 'vitest'
import type { StorageConfig } from '../ports'
import { createOneDriveStorageGateway } from './onedrive'

const base = 'https://graph.example.test/v1.0/me/drive'
const config: StorageConfig = {
  kind: 'onedrive',
  endpoint: 'https://graph.example.test',
  bucket: 'me/drive',
  region: 'auto',
  prefix: 'media',
  credentials: { clientId: 'id', refreshToken: 'refresh', tokenEndpoint: 'https://login.example.test/token' },
  options: { forcePathStyle: true },
}
const root = { id: 'library', folder: {}, parentReference: { driveId: 'drive' } }
const item = {
  id: 'movie',
  name: 'Movie.mp4',
  file: {},
  size: 20,
  eTag: 'v1',
  parentReference: { driveId: 'drive', id: 'library' },
}
const link = (token: string) => `${base}/root/delta?token=${token}`
function fixture(pages: unknown[], initial: unknown = { value: [], '@odata.deltaLink': link('start') }) {
  const state = { root, urls: [] as string[] }
  const gateway = createOneDriveStorageGateway(async (input, init) => {
    const url = new URL(String(input))
    if (url.host === 'login.example.test') return Response.json({ access_token: 'token' })
    state.urls.push(url.href)
    if (url.pathname.endsWith('/root:/media') || url.pathname.endsWith('/root')) return Response.json(state.root)
    if (url.pathname.endsWith('/children')) return Response.json({ value: [item] })
    expect(new Headers(init?.headers).get('deltaExcludeParent')).toBe('true')
    if (url.searchParams.get('token') === 'latest')
      return initial instanceof Response ? initial : Response.json(initial)
    const page = pages.shift()
    return page instanceof Response ? page : Response.json(page)
  })
  return {
    state,
    gateway,
    start: () => gateway.startChanges!(config, 'media'),
    read: (s: string) => gateway.readChanges!(config, 'media', s),
  }
}
describe('OneDrive delta', () => {
  it('reuses the last state per ID and consumes empty intermediate pages [spec: library/scan-changes]', async () => {
    const { start, read, state } = fixture([
      { value: [item], '@odata.nextLink': link('two') },
      { value: [], '@odata.nextLink': link('three') },
      {
        value: [
          { ...item, eTag: 'v2' },
          { id: 'gone', deleted: { state: 'deleted' } },
        ],
        '@odata.deltaLink': link('next'),
      },
      { value: [], '@odata.deltaLink': link('end') },
    ])
    const delta = await read(await start())
    expect(delta?.changes).toMatchObject([
      {
        id: 'movie',
        parentId: 'library',
        file: { objectId: 'movie', revision: JSON.stringify(['onedrive', 'movie', 'eTag', 'v2']) },
      },
      { id: 'gone', removed: true },
    ])
    expect((await read(delta!.checkpoint))?.changes).toEqual([])
    expect(state.urls).toContain(link('next'))
  })
  it.each([
    new Response(null, { status: 410 }),
    { value: [] },
    { value: [item], '@odata.nextLink': link('start') },
    { value: [], '@odata.nextLink': 'https://other.test/secret' },
    { value: [{ id: 'bad' }], '@odata.deltaLink': link('end') },
    { value: [{ ...item, parentReference: { id: 'x', driveId: 'alien' } }], '@odata.deltaLink': link('end') },
    { value: [], '@odata.nextLink': link('more'), '@odata.deltaLink': link('done') },
  ])('discards unreliable pages %#', async (page) => {
    const { start, read, state } = fixture([{ value: [item], '@odata.nextLink': link('two') }, page])
    expect(await read(await start())).toBeNull()
    expect(state.urls.every((url) => url.startsWith(base))).toBe(true)
  })
  it('captures the root folder with a baseline and refuses incomplete initial pages', async () => {
    const { gateway, start } = fixture([])
    const page = await gateway.listFiles(config, { path: 'media', cursor: null, checkpoint: await start() })
    expect(page.folders).toEqual([{ id: 'library', path: 'media' }])
    expect(page.files[0]).toMatchObject({ key: 'media/Movie.mp4', objectId: 'movie' })
    await expect(fixture([], { value: [item] }).start()).rejects.toThrow('invalid starting checkpoint')
    await expect(fixture([], new Response('private-token')).start()).rejects.toThrow('invalid change page')
  })
  it('supports folders and rejects invalidation of the media root', async () => {
    const { start, read } = fixture([
      {
        value: [{ id: 'folder', name: 'Albums', folder: {}, parentReference: { id: 'library' } }],
        '@odata.deltaLink': link('next'),
      },
      { value: [{ id: 'library', deleted: {} }], '@odata.deltaLink': link('end') },
    ])
    const delta = await read(await start())
    expect(delta?.changes).toEqual([
      { id: 'folder', name: 'Albums', folder: true, parentId: 'library', removed: false },
    ])
    expect(await read(delta!.checkpoint)).toBeNull()
  })
  it('bounds change volume and page count', async () => {
    for (const pages of [
      [{ value: Array(1001).fill(item), '@odata.deltaLink': link('end') }],
      Array.from({ length: 10 }, (_, i) => ({ value: [], '@odata.nextLink': link(String(i)) })),
    ]) {
      const { start, read } = fixture(pages)
      expect(await read(await start())).toBeNull()
    }
  })
  it('does not reuse a checkpoint for another root', async () => {
    const { start, read, state } = fixture([])
    const checkpoint = await start()
    state.root = { ...root, id: 'other' }
    expect(await read(checkpoint)).toBeNull()
    expect(state.urls).not.toContain(link('start'))
    expect(await read('invalid')).toBeNull()
  })
})
