import { z } from 'zod'

const quotas = z.record(z.string(), z.number().nullable())

const edition = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  rank: z.number().int(),
  quotas,
  features: z.array(z.string()),
})

export const rulesClaimsSchema = z.object({
  iss: z.string(),
  sub: z.string().min(1),
  iat: z.number(),
  exp: z.number(),
  product_line: z.string().min(1),
  baseline: z.object({ quotas }),
  editions: z.array(edition),
  current: edition
    .extend({ license_id: z.string().min(1) })
    .nullable()
    .default(null),
})

export const RULES_TYP = 'rules+jwt'
