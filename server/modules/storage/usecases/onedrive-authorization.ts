import { encryptConnectorPayload } from '@server/modules/platform'
import { OneDriveOAuthError, type StorageDeps } from '../ports'
import { randomToken, s256CodeChallenge, unsealTransaction } from './authorization-transaction'

const AUTHORIZATION_TTL_MS = 10 * 60 * 1000

interface OneDriveAuthorizationTransaction {
  purpose: 'onedrive-authorization'
  tenantId: string
  clientId: string
  clientSecret: string | null
  state: string
  codeVerifier: string
  expiresAt: number
}

export class OneDriveAuthorizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'OneDriveAuthorizationError'
  }
}

export async function startOneDriveAuthorization(
  deps: Pick<StorageDeps, 'oneDriveOAuth'>,
  secret: string,
  input: { tenantId: string; clientId: string; clientSecret: string | null; redirectUri: string },
  now = Date.now(),
): Promise<{ authorizationUrl: string; transaction: string; expiresAt: number }> {
  if (!deps.oneDriveOAuth) throw new OneDriveAuthorizationError('Microsoft sign-in is not configured.')
  const state = randomToken()
  const codeVerifier = randomToken()
  const authorizationUrl = deps.oneDriveOAuth.authorizationUrl({
    tenantId: input.tenantId,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    state,
    codeChallenge: await s256CodeChallenge(codeVerifier),
  })
  const expiresAt = now + AUTHORIZATION_TTL_MS
  const transaction: OneDriveAuthorizationTransaction = {
    purpose: 'onedrive-authorization',
    tenantId: input.tenantId,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    state,
    codeVerifier,
    expiresAt,
  }
  return { authorizationUrl, transaction: await encryptConnectorPayload(secret, transaction), expiresAt }
}

export async function completeOneDriveAuthorization(
  deps: Pick<StorageDeps, 'oneDriveOAuth'>,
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
  if (!deps.oneDriveOAuth) throw new OneDriveAuthorizationError('Microsoft sign-in is not configured.')
  const transaction = input.transaction
    ? await unsealTransaction<OneDriveAuthorizationTransaction>(secret, input.transaction, 'onedrive-authorization')
    : null
  if (!transaction || transaction.expiresAt < now) {
    throw new OneDriveAuthorizationError(
      'The Microsoft authorization expired or was started elsewhere; start it again.',
    )
  }
  if (!input.state || input.state !== transaction.state) {
    throw new OneDriveAuthorizationError(
      'The Microsoft authorization does not match the one Airtrove started; start it again.',
    )
  }
  if (input.error) {
    throw new OneDriveAuthorizationError(
      input.error === 'access_denied'
        ? 'The authorization was declined in Microsoft.'
        : `Microsoft did not authorize Airtrove (${input.error})${input.errorDescription ? `: ${input.errorDescription}` : '.'}`,
    )
  }
  if (!input.code) throw new OneDriveAuthorizationError('Microsoft returned no authorization code.')
  try {
    return await deps.oneDriveOAuth.redeemCode({
      tenantId: transaction.tenantId,
      clientId: transaction.clientId,
      clientSecret: transaction.clientSecret,
      code: input.code,
      redirectUri: input.redirectUri,
      codeVerifier: transaction.codeVerifier,
    })
  } catch (error) {
    if (error instanceof OneDriveOAuthError) {
      throw new OneDriveAuthorizationError(error.message, { cause: error })
    }
    throw error
  }
}
