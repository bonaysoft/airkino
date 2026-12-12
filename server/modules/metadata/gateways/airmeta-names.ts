import { z } from 'zod'

export const catalogNames = z
  .array(
    z.object({
      value: z.string(),
      locale: z.string().nullish(),
      primary: z.boolean().nullish(),
      source: z.string().optional(),
    }),
  )
  .optional()
