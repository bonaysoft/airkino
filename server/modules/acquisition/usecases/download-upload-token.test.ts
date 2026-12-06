import { describe, expect, it } from 'vitest'
import {
  InvalidDownloadUploadTokenError,
  issueDownloadUploadToken,
  verifyDownloadUploadToken,
} from './download-upload-token'

const SECRET = '0123456789abcdef0123456789abcdef'

describe('download upload token', () => {
  it('issues and verifies a task-scoped upload token', async () => {
    const now = 1_700_000_000_000
    const token = await issueDownloadUploadToken(
      SECRET,
      {
        downloadId: 'dl-1',
        storageId: 'st-1',
        downloaderId: 'dn-1',
        userId: 'user-1',
      },
      now,
      60_000,
    )

    const claims = await verifyDownloadUploadToken(SECRET, token, now + 10_000)
    expect(claims).toEqual({
      downloadId: 'dl-1',
      storageId: 'st-1',
      downloaderId: 'dn-1',
      userId: 'user-1',
      exp: now + 60_000,
    })

    await expect(verifyDownloadUploadToken(SECRET, token, now + 60_001)).rejects.toBeInstanceOf(
      InvalidDownloadUploadTokenError,
    )
    await expect(verifyDownloadUploadToken(SECRET, `${token}tampered`, now + 10_000)).rejects.toBeInstanceOf(
      InvalidDownloadUploadTokenError,
    )
    await expect(verifyDownloadUploadToken(SECRET, 'not-a-valid-token', now + 10_000)).rejects.toBeInstanceOf(
      InvalidDownloadUploadTokenError,
    )
  })
})
