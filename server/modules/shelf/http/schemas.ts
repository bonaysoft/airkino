import { z } from 'zod'

export const mediaKeyParamsSchema = z.object({ mediaKey: z.string().trim().min(1) })
