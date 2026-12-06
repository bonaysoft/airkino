import type { MusicSourceHealthCheck, MusicSourcePlatformSummary, MusicSourceSummary } from '@shared/types/acquisition'
import type { MusicSourceSignIn } from '@shared/types/subscriptions'
import { apiRequest, mergePatch } from './client'

// Admin › Indexers › Music sources: mirrors server/http/music-sources.ts.

export async function listMusicSources() {
  return apiRequest<{ items: MusicSourceSummary[] }>('/api/music-sources', 'Failed to load music sources.')
}

export async function listMusicSourcePlatforms() {
  return apiRequest<{ items: MusicSourcePlatformSummary[] }>(
    '/api/music-source-platforms',
    'Failed to load music services.',
  )
}

export async function updateMusicSource(id: string, input: { enabled?: boolean; priority?: number }) {
  return apiRequest<MusicSourceSummary>(`/api/music-sources/${id}`, 'Failed to update the music source.', {
    ...mergePatch(input),
  })
}

export async function deleteMusicSource(id: string) {
  return apiRequest<void>(`/api/music-sources/${id}`, 'Failed to remove the music source.', { method: 'DELETE' })
}

export async function checkMusicSourceHealth(id: string) {
  return apiRequest<MusicSourceHealthCheck>(
    `/api/music-sources/${id}/health-checks`,
    'Failed to check the music source.',
    { method: 'POST' },
  )
}

type SignInResource = MusicSourceSignIn['attempt'] & {
  source: MusicSourceSignIn['source']
  links: Record<string, string>
}

function signInResult(resource: SignInResource): MusicSourceSignIn {
  const { source, links: _links, ...attempt } = resource
  return { attempt, source }
}

export async function startMusicSourceSignIn(platform: string, method: string, input: Record<string, string> = {}) {
  const response = await apiRequest<SignInResource>('/api/music-source-sign-ins', 'Failed to start the sign-in.', {
    method: 'POST',
    body: JSON.stringify({ platform, method, input }),
  })
  return signInResult(response)
}

export async function getMusicSourceSignIn(id: string) {
  return signInResult(
    await apiRequest<SignInResource>(`/api/music-source-sign-ins/${id}`, 'Failed to load the sign-in.'),
  )
}

export async function submitMusicSourceChallengeResponse(id: string, input: Record<string, string>) {
  await apiRequest(`/api/music-source-sign-ins/${id}/challenge-response`, 'Failed to continue the sign-in.', {
    method: 'PUT',
    body: JSON.stringify({ input }),
  })
  return getMusicSourceSignIn(id)
}
