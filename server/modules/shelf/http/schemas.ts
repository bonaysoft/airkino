import { z } from 'zod'

/** A work in the path, by its media key. */
export const mediaKeyParamsSchema = z.object({ mediaKey: z.string().trim().min(1) })
