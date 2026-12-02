import { describe, expect, it } from 'vitest'
import {
  buildR2Endpoint,
  buildRegionEndpoint,
  buildWizardStorageInput,
  createWizardForm,
  extractB2Region,
  parseRcloneConfig,
  resolveWizardEndpoint,
  resolveWizardPrefix,
} from './storage-presets'

describe('storage-presets', () => {
  it('derives endpoints for Cloudflare R2, AWS, OSS, and COS presets', () => {
    expect(buildR2Endpoint('acc123')).toBe('https://acc123.r2.cloudflarestorage.com')
    expect(buildR2Endpoint('https://acc123.r2.cloudflarestorage.com')).toBe('https://acc123.r2.cloudflarestorage.com')
    expect(buildRegionEndpoint('s3_aws', 'ap-northeast-1')).toBe('https://s3.ap-northeast-1.amazonaws.com')
    expect(buildRegionEndpoint('s3_oss', 'oss-cn-hangzhou')).toBe('https://oss-cn-hangzhou.aliyuncs.com')
    expect(buildRegionEndpoint('s3_cos', 'ap-guangzhou')).toBe('https://cos.ap-guangzhou.myqcloud.com')
    expect(extractB2Region('https://s3.us-west-004.backblazeb2.com')).toBe('us-west-004')
  })

  it('builds StorageInput payloads for S3, ZPan, Google Drive, and OneDrive', () => {
    const r2 = createWizardForm('s3_r2', true)
    r2.r2AccountId = 'acc999'
    r2.bucket = 'movies'
    r2.accessKeyId = 'ak'
    r2.secretAccessKey = 'sk'
    expect(resolveWizardEndpoint(r2)).toBe('https://acc999.r2.cloudflarestorage.com')
    expect(resolveWizardPrefix(r2)).toBe('Airkino')
    expect(buildWizardStorageInput(r2)).toMatchObject({
      kind: 's3',
      endpoint: 'https://acc999.r2.cloudflarestorage.com',
      bucket: 'movies',
      region: 'auto',
      prefix: 'Airkino',
      forcePathStyle: true,
      isDefault: true,
    })

    const gdrive = createWizardForm('google_drive', false)
    gdrive.clientId = 'cid'
    gdrive.clientSecret = 'csec'
    gdrive.refreshToken = 'rtok'
    expect(resolveWizardPrefix(gdrive)).toBeNull()
    expect(buildWizardStorageInput(gdrive)).toMatchObject({
      kind: 'google_drive',
      bucket: 'root',
      prefix: null,
      credentials: { clientId: 'cid', clientSecret: 'csec', refreshToken: 'rtok' },
    })
  })

  it('parses rclone.conf sections for S3 providers, Google Drive, and OneDrive', () => {
    const b2 = parseRcloneConfig(
      '[my-b2]\ntype = s3\nprovider = Backblaze\nendpoint = https://s3.eu-central-003.backblazeb2.com\naccess_key_id = k1\nsecret_access_key = s1',
      true,
    )
    expect(b2?.form.presetId).toBe('s3_b2')
    expect(b2?.form.region).toBe('eu-central-003')

    const drive = parseRcloneConfig(
      '[gdrive]\ntype = drive\nclient_id = cid\nclient_secret = csec\ntoken = {"refresh_token":"1//abc"}\nroot_folder_id = folder123',
      false,
    )
    expect(drive?.form.presetId).toBe('google_drive')
    expect(drive?.form.refreshToken).toBe('1//abc')
    expect(drive?.form.bucket).toBe('folder123')

    const onedrive = parseRcloneConfig(
      '[od]\ntype = onedrive\nclient_id = cid2\ntoken = {"refresh_token":"od-tok"}\ndrive_id = d99',
      false,
    )
    expect(onedrive?.form.presetId).toBe('onedrive')
    expect(onedrive?.form.bucket).toBe('drives/d99')

    expect(parseRcloneConfig('not a config', false)).toBeNull()
  })
})
