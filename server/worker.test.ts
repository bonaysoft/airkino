import type { Env } from '@server/env'
import worker from '@server/worker'
import { describe, expect, it, vi } from 'vitest'

// Routing only: the environment is used as given, without the D1-backed resolution.
vi.mock('@server/composition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@server/composition')>()),
  resolveRuntimeEnv: async (env: Env) => env,
}))

const executionContext = {
  passThroughOnException: vi.fn(),
  waitUntil: vi.fn(),
} as unknown as ExecutionContext

function createEnv() {
  const assetsFetch = vi.fn(async () => new Response('frontend asset'))
  const env = {
    ASSETS: { fetch: assetsFetch },
    PUBLIC_APP_ORIGIN: 'https://airkino.test',
    authSecret: 'unit-test-better-auth-secret-0123456789abcdef',
    connectorCredentialsSecret: 'unit-test-connector-credentials-secret-0123456789',
    downloadResourceRefSecret: 'unit-test-download-resource-ref-secret-0123456789',
    settings: { mailFrom: null, trakt: null, musicAutoTagging: false, stremioLiveStreamLimit: 2 },
  } as unknown as Env

  return { assetsFetch, env }
}

describe('worker fetch routing', () => {
  it('leaves the old protected resource metadata URL to the static assets', async () => {
    const { assetsFetch, env } = createEnv()

    await worker.fetch(
      new Request('https://airkino.test/.well-known/oauth-protected-resource/api'),
      env,
      executionContext,
    )

    expect(assetsFetch).toHaveBeenCalledOnce()
  })

  it('routes the Stremio addon through the application', async () => {
    const { assetsFetch, env } = createEnv()

    const response = await worker.fetch(
      new Request('https://airkino.test/stremio/x/manifest.json'),
      env,
      executionContext,
    )

    expect(response.status).toBe(401)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(assetsFetch).not.toHaveBeenCalled()
  })

  it('routes frontend paths through the asset binding', async () => {
    const { assetsFetch, env } = createEnv()
    const request = new Request('https://airkino.test/library')

    const response = await worker.fetch(request, env, executionContext)

    expect(await response.text()).toBe('frontend asset')
    expect(assetsFetch).toHaveBeenCalledOnce()
    expect(assetsFetch).toHaveBeenCalledWith(request)
  })
})
