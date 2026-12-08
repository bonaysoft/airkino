import { encryptConnectorPayload } from '@server/modules/platform'
import type { StorageDeps } from '../ports'
import { GoogleDriveOAuthError } from '../ports'
import { randomToken, s256CodeChallenge, unsealTransaction } from './authorization-transaction'

const AUTHORIZATION_TTL_MS = 10 * 60 * 1000

interface GoogleDriveAuthorizationTransaction {
  purpose: 'google-drive-authorization'
  clientId: string
  clientSecret: string
  state: string
  codeVerifier: string
  expiresAt: number
}

export class GoogleDriveAuthorizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'GoogleDriveAuthorizationError'
  }
}

export async function startGoogleDriveAuthorization(
  deps: Pick<StorageDeps, 'googleDriveOAuth'>,
  secret: string,
  input: { clientId: string; clientSecret: string; redirectUri: string },
  now = Date.now(),
): Promise<{ authorizationUrl: string; transaction: string; expiresAt: number }> {
  if (!deps.googleDriveOAuth) throw new GoogleDriveAuthorizationError('Google sign-in is not configured.')
  const state = randomToken()
  const codeVerifier = randomToken()
  const authorizationUrl = deps.googleDriveOAuth.authorizationUrl({
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    state,
    codeChallenge: await s256CodeChallenge(codeVerifier),
  })
  const expiresAt = now + AUTHORIZATION_TTL_MS
  const transaction: GoogleDriveAuthorizationTransaction = {
    purpose: 'google-drive-authorization',
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    state,
    codeVerifier,
    expiresAt,
  }
  return { authorizationUrl, transaction: await encryptConnectorPayload(secret, transaction), expiresAt }
}

export async function completeGoogleDriveAuthorization(
  deps: Pick<StorageDeps, 'googleDriveOAuth'>,
  secret: string,
  input: {
    transaction: string | undefined
    state: string | undefined
    code: string | undefined
    error: string | undefined
    errorDescription: string | undefined
    redirectUri: string
  },
  now = Date.now(),
): Promise<{ refreshToken: string; account: string | null }> {
  if (!deps.googleDriveOAuth) throw new GoogleDriveAuthorizationError('Google sign-in is not configured.')
  const transaction = input.transaction
    ? await unsealTransaction<GoogleDriveAuthorizationTransaction>(
        secret,
        input.transaction,
        'google-drive-authorization',
      )
    : null
  if (!transaction || transaction.expiresAt < now) {
    throw new GoogleDriveAuthorizationError(
      'The Google authorization expired or was started elsewhere; start it again.',
    )
  }
  if (!input.state || input.state !== transaction.state) {
    throw new GoogleDriveAuthorizationError(
      'The Google authorization does not match the one Airtrove started; start it again.',
    )
  }
  if (input.error) {
    throw new GoogleDriveAuthorizationError(
      input.error === 'access_denied'
        ? 'The authorization was declined in Google.'
        : `Google did not authorize Airtrove (${input.error})${input.errorDescription ? `: ${input.errorDescription}` : '.'}`,
    )
  }
  if (!input.code) throw new GoogleDriveAuthorizationError('Google returned no authorization code.')
  try {
    return await deps.googleDriveOAuth.redeemCode({
      clientId: transaction.clientId,
      clientSecret: transaction.clientSecret,
      code: input.code,
      redirectUri: input.redirectUri,
      codeVerifier: transaction.codeVerifier,
    })
  } catch (error) {
    if (error instanceof GoogleDriveOAuthError) {
      throw new GoogleDriveAuthorizationError(error.message, { cause: error })
    }
    throw error
  }
}
