import type { StorageConfig, StorageGateway, StoredFile, StoredFilePage } from '@server/usecases/ports'
import { describe, expect, it, vi } from 'vitest'
import { walkFolders } from './folder-walk'
import { createGoogleDriveStorageGateway } from './google-drive'
import { createOneDriveStorageGateway } from './onedrive'
import { createS3StorageGateway } from './s3'
import { createZpanStorageGateway } from './zpan'

type Route = (url: URL, init: RequestInit | undefined) => Response | undefined

/** A fetch that answers from the first route that matches, and records every request. */
function fakeFetch(...routes: Route[]) {
  const calls: Array<{ url: URL; init?: RequestInit }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    for (const route of routes) {
      const response = route(url, init)
      if (response) return response
    }
    return new Response('unexpected', { status: 500 })
  })
  return { fetchMock: fetchMock as unknown as typeof fetch, calls }
}

async function listAll(gateway: StorageGateway, config: StorageConfig, path: string) {
  const files: StoredFile[] = []
  let cursor: string | null = null
  do {
    const page = await gateway.listFiles(config, { path, cursor })
    files.push(...page.files)
    cursor = page.cursor
  } while (cursor)
  return files
}

const token: Route = (url) =>
  url.pathname.endsWith('/token') ? Response.json({ access_token: 'access-token' }) : undefined

describe('folder walk', () => {
  it('visits subfolders after the pages of the current folder', async () => {
    const tree: Record<string, { files: string[]; folders: string[] }> = {
      '': { files: ['a'], folders: ['x', 'y'] },
      x: { files: ['x/b'], folders: [] },
      y: { files: [], folders: [] },
    }
    const visited: string[] = []
    let cursor: string | null = null
    do {
      const page: StoredFilePage = await walkFolders('', cursor, async (folder: string, pageToken) => {
        visited.push(`${folder}:${pageToken ?? 'first'}`)
        const node = tree[folder]
        const firstPage = pageToken === null && folder === ''
        return {
          files: (firstPage ? node.files : []).map((key) => ({ key, name: key, sizeBytes: 1 })),
          folders: firstPage ? node.folders : [],
          next: firstPage ? 'second' : null,
        }
      })
      cursor = page.cursor
    } while (cursor)
    expect(visited).toEqual([':first', ':second', 'x:first', 'y:first'])
  })
})

describe('S3 listing and links', () => {
  const config: StorageConfig = {
    kind: 's3',
    endpoint: 'https://s3.example.test',
    bucket: 'media',
    region: 'us-east-1',
    prefix: null,
    credentials: { accessKeyId: 'AKIA', secretAccessKey: 'SECRET' },
    options: { forcePathStyle: true },
  }

  it('lists the objects under a folder page by page, skipping folder markers', async () => {
    const { fetchMock, calls } = fakeFetch((url) => {
      if (url.searchParams.get('list-type') !== '2') return undefined
      return url.searchParams.get('continuation-token')
        ? new Response(
            '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>Movies/B &amp; C.mkv</Key><Size>7</Size></Contents></ListBucketResult>',
          )
        : new Response(
            '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>t2</NextContinuationToken><Contents><Key>Movies/A.mkv</Key><Size>5</Size></Contents><Contents><Key>Movies/</Key><Size>0</Size></Contents></ListBucketResult>',
          )
    })
    const files = await listAll(createS3StorageGateway(fetchMock), config, '/Movies/')
    expect(files).toEqual([
      { key: 'Movies/A.mkv', name: 'A.mkv', sizeBytes: 5 },
      { key: 'Movies/B & C.mkv', name: 'B & C.mkv', sizeBytes: 7 },
    ])
    expect(calls[0].url.searchParams.get('prefix')).toBe('Movies/')
    expect(calls[0].url.searchParams.get('max-keys')).toBe('200')
    expect(calls[1].url.searchParams.get('continuation-token')).toBe('t2')
  })

  it('fails loudly when listing fails', async () => {
    const { fetchMock } = fakeFetch(() => new Response('denied', { status: 403 }))
    await expect(createS3StorageGateway(fetchMock).listFiles(config, { path: '', cursor: null })).rejects.toThrow(
      'S3 ListObjectsV2 failed with HTTP 403.',
    )
  })

  it('locates an upload at its objectKey when the object exists', async () => {
    const { fetchMock } = fakeFetch((url, init) => {
      if (init?.method !== 'HEAD') return undefined
      if (url.pathname.includes('gone')) return new Response(null, { status: 404 })
      if (url.pathname.includes('denied')) return new Response(null, { status: 403 })
      return new Response(null, { status: 200 })
    })
    const gateway = createS3StorageGateway(fetchMock)
    expect(await gateway.locateUpload(config, 'lib/dl/A.mkv')).toBe('lib/dl/A.mkv')
    expect(await gateway.locateUpload(config, 'lib/dl/gone.mkv')).toBeNull()
    await expect(gateway.locateUpload(config, 'lib/dl/denied.mkv')).rejects.toThrow('HeadObject failed with HTTP 403')
  })
})

describe('ZPan listing and links', () => {
  const config: StorageConfig = {
    kind: 'zpan',
    endpoint: 'https://zpan.example.test',
    bucket: 'default',
    region: 'auto',
    prefix: '/airkino/',
    credentials: { clientId: 'client-1', clientSecret: 'client-secret-1', refreshToken: 'refresh-1' },
    options: { forcePathStyle: true },
    session: { accessToken: async () => 'zpan-access-token', invalidate: () => undefined },
  }
  const objects: Route = (url) => {
    if (url.pathname === '/api/objects/obj-a')
      return Response.json({ id: 'obj-a', downloadUrl: 'https://cdn.zpan.test/a' })
    if (url.pathname === '/api/objects/obj-nolink') return Response.json({ id: 'obj-nolink' })
    if (url.pathname !== '/api/objects') return undefined
    const parent = url.searchParams.get('parent')
    const name = url.searchParams.get('name')
    const entry = (id: string, entryName: string, dirtype: number, size: number) => ({
      id,
      name: entryName,
      parent,
      size,
      dirtype,
    })
    if (name) {
      return Response.json({
        items:
          name === 'A.mkv' && (parent === 'airkino' || parent === 'airkino/Movies')
            ? [entry('obj-a', 'A.mkv', 0, 5)]
            : name === 'NoLink.mkv'
              ? [entry('obj-nolink', 'NoLink.mkv', 0, 1)]
              : [],
        nextPageToken: null,
      })
    }
    if (parent === 'Movies' && !url.searchParams.get('pageToken')) {
      return Response.json({ items: [entry('obj-a', 'A.mkv', 0, 5), entry('dir-x', 'X', 1, 0)], nextPageToken: 'p2' })
    }
    if (parent === 'Movies') return Response.json({ items: [entry('obj-b', 'B.mkv', 0, 6)], nextPageToken: null })
    if (parent === 'Movies/X') return Response.json({ items: [entry('obj-c', 'C.mkv', 0, 7)], nextPageToken: null })
    return Response.json({ items: 'invalid' })
  }

  it('lists a folder tree by path', async () => {
    const { fetchMock } = fakeFetch(objects)
    expect(await listAll(createZpanStorageGateway(fetchMock), config, 'Movies')).toEqual([
      { key: 'Movies/A.mkv', name: 'A.mkv', sizeBytes: 5 },
      { key: 'Movies/B.mkv', name: 'B.mkv', sizeBytes: 6 },
      { key: 'Movies/X/C.mkv', name: 'C.mkv', sizeBytes: 7 },
    ])
  })

  it('rejects a malformed listing', async () => {
    const { fetchMock } = fakeFetch(objects)
    await expect(
      createZpanStorageGateway(fetchMock).listFiles(config, { path: 'Other', cursor: null }),
    ).rejects.toThrow('ZPan object list response is invalid.')
  })

  it('locates an upload at its object key and links it by path', async () => {
    const { fetchMock, calls } = fakeFetch(objects)
    const gateway = createZpanStorageGateway(fetchMock)
    expect(await gateway.locateUpload(config, 'airkino/Movies/A.mkv')).toBe('airkino/Movies/A.mkv')
    expect(calls[0].url.searchParams.get('parent')).toBe('airkino/Movies')
    expect(calls[0].url.searchParams.get('name')).toBe('A.mkv')
    expect(await gateway.locateUpload(config, 'airkino/Movies/missing.mkv')).toBeNull()

    expect(await gateway.createDownloadLink?.(config, { objectKey: 'airkino/A.mkv', expiresInSeconds: 60 })).toBe(
      'https://cdn.zpan.test/a',
    )
    await expect(
      gateway.createDownloadLink?.(config, { objectKey: 'missing.mkv', expiresInSeconds: 60 }),
    ).rejects.toThrow('ZPan file not found: missing.mkv')
    await expect(
      gateway.createDownloadLink?.(config, { objectKey: 'NoLink.mkv', expiresInSeconds: 60 }),
    ).rejects.toThrow('did not include a downloadUrl')
  })
})

describe('OneDrive listing and links', () => {
  const config: StorageConfig = {
    kind: 'onedrive',
    endpoint: 'https://graph.example.test',
    bucket: 'me/drive',
    region: 'auto',
    prefix: 'media',
    credentials: { clientId: 'id', refreshToken: 'refresh', tokenEndpoint: 'https://login.example.test/token' },
    options: { forcePathStyle: true },
  }
  const graph: Route = (url) => {
    const path = decodeURIComponent(url.pathname)
    if (path === '/v1.0/me/drive/root/children') {
      return Response.json({
        value: [
          { id: 'i1', name: 'A.mkv', size: 5, file: {} },
          { id: 'f1', name: 'Shows', folder: {} },
        ],
        '@odata.nextLink': 'https://graph.example.test/v1.0/me/drive/root/children?page=2',
      })
    }
    if (path === '/v1.0/me/drive/root:/Shows:/children')
      return Response.json({ value: [{ id: 'i3', name: 'S01E01.mkv', file: {} }] })
    if (path === '/v1.0/me/drive/root:/media/A.mkv') {
      return Response.json({ id: 'i1', '@microsoft.graph.downloadUrl': 'https://dl.example.test/a' })
    }
    if (path === '/v1.0/me/drive/root:/media/nolink.mkv') return Response.json({ id: 'i9' })
    if (path === '/v1.0/me/drive/root:/media/denied.mkv') return new Response(null, { status: 403 })
    return new Response(null, { status: 404 })
  }
  const nextPage: Route = (url) =>
    url.searchParams.get('page') === '2'
      ? Response.json({
          value: [
            {
              id: 'i2',
              name: 'B.mkv',
              size: 6,
              file: {},
              video: {
                width: 1920,
                height: 800,
                duration: 7_500_000,
                fourCC: 'H264',
                audioFormat: 'DTS',
                audioChannels: 6,
              },
            },
            { id: 'i4', name: 'C.mkv', size: 7, file: {}, video: {} },
          ],
        })
      : undefined

  it('lists the drive tree by path, following next links', async () => {
    const { fetchMock } = fakeFetch(token, nextPage, graph)
    expect(await listAll(createOneDriveStorageGateway(fetchMock), config, '')).toEqual([
      { key: 'A.mkv', name: 'A.mkv', sizeBytes: 5 },
      {
        key: 'B.mkv',
        name: 'B.mkv',
        sizeBytes: 6,
        // OneDrive's video facet: picture size, length and codecs.
        media: {
          width: 1920,
          height: 800,
          durationSeconds: 7500,
          videoCodec: 'H264',
          audioCodec: 'DTS',
          audioChannels: 6,
        },
      },
      {
        key: 'C.mkv',
        name: 'C.mkv',
        sizeBytes: 7,
        media: {
          width: null,
          height: null,
          durationSeconds: null,
          videoCodec: null,
          audioCodec: null,
          audioChannels: null,
        },
      },
      { key: 'Shows/S01E01.mkv', name: 'S01E01.mkv', sizeBytes: 0 },
    ])
  })

  it('locates an upload at its objectKey and links it with its pre-authenticated URL', async () => {
    const { fetchMock } = fakeFetch(token, graph)
    const gateway = createOneDriveStorageGateway(fetchMock)
    expect(await gateway.locateUpload(config, 'media/A.mkv')).toBe('media/A.mkv')
    expect(await gateway.locateUpload(config, 'media/gone.mkv')).toBeNull()
    await expect(gateway.locateUpload(config, 'media/denied.mkv')).rejects.toThrow('get item failed with HTTP 403')
    expect(await gateway.createDownloadLink?.(config, { objectKey: 'media/A.mkv', expiresInSeconds: 60 })).toBe(
      'https://dl.example.test/a',
    )
    await expect(
      gateway.createDownloadLink?.(config, { objectKey: 'media/nolink.mkv', expiresInSeconds: 60 }),
    ).rejects.toThrow('did not include a download URL')
    await expect(
      gateway.createDownloadLink?.(config, { objectKey: 'media/denied.mkv', expiresInSeconds: 60 }),
    ).rejects.toThrow('OneDrive get item failed with HTTP 403.')
  })
})

describe('Google Drive listing', () => {
  const config: StorageConfig = {
    kind: 'google_drive',
    endpoint: 'https://drive.example.test',
    bucket: 'folder-root',
    region: 'auto',
    prefix: null,
    credentials: {
      clientId: 'id',
      clientSecret: 'secret',
      refreshToken: 'refresh',
      tokenEndpoint: 'https://oauth.example.test/token',
    },
    options: { forcePathStyle: true },
  }
  const files: Route = (url) => {
    if (url.pathname !== '/drive/v3/files') return undefined
    const q = url.searchParams.get('q') ?? ''
    const folder = 'application/vnd.google-apps.folder'
    if (q.startsWith("name = 'Movies'"))
      return Response.json({ files: [{ id: 'folder-movies', name: 'Movies', mimeType: folder }] })
    if (q.startsWith("name = 'Nope'") || q.startsWith("name = 'dl-1'")) return Response.json({ files: [] })
    if (q.startsWith("name = 'A.mkv'"))
      return Response.json({ files: [{ id: 'file-a', name: 'A.mkv', mimeType: 'video/x-matroska' }] })
    if (q.startsWith("name = 'O\\'Brien.mkv'")) return Response.json({ files: [] })
    if (q === "'folder-movies' in parents and trashed = false") {
      return url.searchParams.get('pageToken')
        ? Response.json({ files: [{ id: 'sub', name: 'Sub', mimeType: folder }] })
        : Response.json({
            files: [
              {
                id: 'file-a',
                name: 'A.mkv',
                mimeType: 'video/x-matroska',
                size: '5',
                videoMediaMetadata: { width: 1920, height: 800, durationMillis: '7500000' },
              },
              { id: 'file-c', name: 'C.mkv', mimeType: 'video/x-matroska', size: '6', videoMediaMetadata: {} },
            ],
            nextPageToken: 't2',
          })
    }
    if (q === "'sub' in parents and trashed = false")
      return Response.json({ files: [{ id: 'file-b', name: 'B.mkv', mimeType: 'video/mp4' }] })
    return new Response('denied', { status: 403 })
  }

  it('resolves the folder path, then lists its tree by path', async () => {
    const { fetchMock } = fakeFetch(token, files)
    const gateway = createGoogleDriveStorageGateway(fetchMock)
    expect(await listAll(gateway, config, 'Movies')).toEqual([
      {
        key: 'Movies/A.mkv',
        name: 'A.mkv',
        sizeBytes: 5,
        // Drive reports a processed video's picture size and length, not its codecs.
        media: {
          width: 1920,
          height: 800,
          durationSeconds: 7500,
          videoCodec: null,
          audioCodec: null,
          audioChannels: null,
        },
      },
      {
        key: 'Movies/C.mkv',
        name: 'C.mkv',
        sizeBytes: 6,
        media: {
          width: null,
          height: null,
          durationSeconds: null,
          videoCodec: null,
          audioCodec: null,
          audioChannels: null,
        },
      },
      { key: 'Movies/Sub/B.mkv', name: 'B.mkv', sizeBytes: 0 },
    ])
    await expect(gateway.listFiles(config, { path: 'Nope', cursor: null })).rejects.toThrow(
      'Google Drive folder not found: Nope',
    )
    await expect(gateway.listFiles(config, { path: '', cursor: null })).rejects.toThrow(
      'list files failed with HTTP 403',
    )
  })

  it('reads a file by path with an authorized request instead of a link', async () => {
    const { fetchMock } = fakeFetch(token, files)
    const gateway = createGoogleDriveStorageGateway(fetchMock)
    expect(gateway.createDownloadLink).toBeUndefined()
    expect(await gateway.createDownloadRequest?.(config, { objectKey: '/Movies/A.mkv' })).toEqual({
      url: 'https://drive.example.test/drive/v3/files/file-a?alt=media&supportsAllDrives=true',
      headers: { Authorization: 'Bearer access-token' },
    })
    await expect(gateway.createDownloadRequest?.(config, { objectKey: "O'Brien.mkv" })).rejects.toThrow(
      "Google Drive file not found: O'Brien.mkv",
    )
  })

  it('locates an upload at its object key', async () => {
    const { fetchMock } = fakeFetch(token, files)
    const gateway = createGoogleDriveStorageGateway(fetchMock)
    expect(await gateway.locateUpload(config, 'Movies/A.mkv')).toBe('Movies/A.mkv')
    expect(await gateway.locateUpload(config, 'dl-1/A.mkv')).toBeNull()
    expect(await gateway.locateUpload(config, "O'Brien.mkv")).toBeNull()
  })
})
