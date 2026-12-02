import { readConfig } from '@server/config'
import { DpopCredentialError, type DpopTokenPrincipal } from '@server/usecases/identity'
import { adoptSiteOrigin } from '@server/usecases/instance-settings'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppEnv, Principal } from './context'
import { problem } from './protocol'
import { agentScopeForRequest } from './resource-authorization'

export const requireAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authorization = c.req.header('Authorization')
  if (authorization) return authenticateAgent(c, next)

  const session = await c.get('deps').accounts.getSession(c.req.raw.headers)
  if (!session) {
    const agentTokens = readConfig(c.env).agentTokens
    if (agentTokens && agentScopeForRequest(c.req.method, apiPath(c.req.path))) {
      c.header('WWW-Authenticate', dpopChallenge(agentTokens.allowedAlgorithms))
    }
    return problem(c, 401, 'authentication-required', 'Authentication required')
  }
  if (session.user.mustChangePassword) {
    return problem(c, 403, 'password-change-required', 'Choose your own password before using Airkino')
  }
  c.set('principal', { kind: 'human', userId: session.user.id, role: session.user.role, scopes: ['*'] })
  c.set('user', session.user)
  if (session.user.role === 'admin') await adoptRequestOrigin(c)
  await next()
}

/**
 * With no site origin saved, the first signed-in administrator's origin becomes the site origin.
 * An anonymous request never saves one, so a stray hostname cannot claim the instance.
 */
async function adoptRequestOrigin(c: Context<AppEnv>) {
  if (c.env.siteOriginSource !== 'request' || !c.env.PUBLIC_APP_ORIGIN) return
  c.env.PUBLIC_APP_ORIGIN = await adoptSiteOrigin(c.get('deps'), c.env.PUBLIC_APP_ORIGIN, Date.now())
  c.env.siteOriginSource = 'setting'
}

/** Administrators are signed-in humans with the admin role; agents never act as one. */
export function isAdministrator(c: Context<AppEnv>): boolean {
  const principal = c.get('principal')
  return principal.kind === 'human' && principal.role === 'admin'
}

export const requireAdminMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isAdministrator(c)) {
    return problem(c, 403, 'administrator-required', 'Administrator access required')
  }
  await next()
}

async function authenticateAgent(c: Context<AppEnv>, next: () => Promise<unknown>) {
  const agentTokens = readConfig(c.env).agentTokens
  if (!agentTokens) return problem(c, 401, 'invalid-token', 'This instance accepts no Agent tokens')
  const algorithms = agentTokens.allowedAlgorithms
  let token: DpopTokenPrincipal
  try {
    token = await c.get('deps').dpopTokenValidator.validate(c.req.raw)
  } catch (error) {
    if (error instanceof DpopCredentialError) {
      c.header('WWW-Authenticate', dpopChallenge(algorithms, error.kind))
      return problem(c, 401, error.kind.replaceAll('_', '-'), 'The DPoP credential is invalid')
    }
    throw error
  }

  const identityRepo = c.get('deps').identityRepo
  const accepted = await identityRepo.recordDpopProof(
    token.issuer,
    token.proofJti,
    token.keyThumbprint,
    token.replayExpiresAt,
    new Date().toISOString(),
  )
  if (!accepted) {
    c.header('WWW-Authenticate', dpopChallenge(algorithms, 'invalid_dpop_proof'))
    return problem(c, 401, 'invalid-dpop-proof', 'The DPoP credential is invalid')
  }
  const user = await identityRepo.findUserByExternalIdentity(token.issuer, token.subject)
  if (user === 'disabled') return problem(c, 403, 'identity-disabled', 'The account is disabled')
  if (!user) return problem(c, 403, 'identity-not-linked', 'No Airkino account is linked to this identity')
  const principal: Principal = {
    kind: 'agent',
    userId: user.id,
    role: user.role,
    scopes: token.scopes,
    actor: token.actor,
  }
  c.set('principal', principal)
  c.set('user', user)
  const requiredScope = agentScopeForRequest(c.req.method, apiPath(c.req.path))
  if (!requiredScope) return problem(c, 403, 'agent-operation-forbidden', 'This operation is not available to Agents')
  if (!principal.scopes.includes(requiredScope)) {
    c.header('WWW-Authenticate', dpopChallenge(algorithms, 'insufficient_scope', requiredScope))
    return problem(c, 403, 'insufficient-scope', 'The access token lacks the required scope')
  }
  await next()
}

function apiPath(path: string): string {
  return path.startsWith('/api/') ? path.slice(4) : path
}

function dpopChallenge(
  algorithms: string[],
  error?: DpopCredentialError['kind'] | 'insufficient_scope',
  scope?: string,
): string {
  const parameters = [`algs="${algorithms.join(' ')}"`]
  if (error) parameters.push(`error="${error}"`)
  if (scope) parameters.push(`scope="${scope}"`)
  return `DPoP ${parameters.join(', ')}`
}
