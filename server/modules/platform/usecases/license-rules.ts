import type { EditionQuotas, EditionRulesEdition, ProFeature } from '@shared/editions'
import { isProFeature } from '@shared/editions'
import { RULES_TYP, rulesClaimsSchema } from '@shared/license-rules'
import { jwtVerify } from 'jose'

export const PINNED_RULES_KEY = 'N_r-lhhAfhR8sOk0pl8zlzU5dNRl2tvpUT94uODPZ1w'

const PRODUCT_LINE = 'airtrove'

export interface VerifiedRules {
  baseline: EditionQuotas
  editions: Array<EditionRulesEdition & { features: ProFeature[] }>
  current: (EditionRulesEdition & { licenseId: string; features: ProFeature[] }) | null
}

export async function verifyRules(
  certificate: string | null | undefined,
  input: { instanceId: string | null; publicKey: string; now?: number },
): Promise<VerifiedRules | null> {
  if (!certificate || !input.instanceId) return null
  try {
    const { payload } = await jwtVerify(
      certificate,
      { kty: 'OKP', crv: 'Ed25519', x: input.publicKey },
      {
        typ: RULES_TYP,
        currentDate: new Date(input.now ?? Date.now()),
        subject: input.instanceId,
      },
    )
    const claims = rulesClaimsSchema.safeParse(payload)
    if (!claims.success || claims.data.product_line !== PRODUCT_LINE) return null
    const { baseline, editions, current } = claims.data
    return {
      baseline: baseline.quotas,
      editions: editions.map((edition) => ({ ...edition, features: edition.features.filter(isProFeature) })),
      current: current
        ? {
            ...current,
            licenseId: current.license_id,
            features: current.features.filter(isProFeature),
          }
        : null,
    }
  } catch {
    return null
  }
}
