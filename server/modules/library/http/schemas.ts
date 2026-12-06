import { z } from 'zod'

/** A file of the library, by its catalog id: a UUIDv7 without dashes. */
export const libraryFileId = z.string().regex(/^[0-9a-f]{32}$/u)

/** A work in the path, by its media key. */
export const mediaKeyParamsSchema = z.object({ mediaKey: z.string().trim().min(1) })
