import { passkeyClient } from '@better-auth/passkey/client'
import { createAuthClient } from 'better-auth/client'
import { adminClient } from 'better-auth/client/plugins'

/** Airkino's account endpoints (Better Auth) under /auth. */
export const authClient = createAuthClient({
  baseURL: typeof window === 'undefined' ? 'http://localhost' : window.location.origin,
  basePath: '/auth',
  plugins: [passkeyClient(), adminClient()],
  // Resolve fetch per call, so the browser's (or a test's) current fetch is used.
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
})
