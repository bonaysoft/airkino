import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import { Hono } from 'hono'
import { z } from 'zod'
import { MemberSelfChangeError, removeMember } from '../usecases/members'
import type { IdentityEnv } from './env'

const memberParamsSchema = z.object({ userId: z.string().trim().min(1).max(200) })

/** Admin › Users: removing a member, for administrators (`app.ts`). The page is composed in views. */
export const memberRemovalRoutes = new Hono<IdentityEnv>()

memberRemovalRoutes.delete('/members/:userId', zValidator('param', memberParamsSchema), async (c) => {
  try {
    await removeMember(c.get('deps'), c.get('principal').userId, c.req.valid('param').userId, Date.now())
    return c.body(null, 204)
  } catch (error) {
    if (error instanceof MemberSelfChangeError) {
      return problem(c, 409, 'member-change-refused', 'The member cannot be changed this way', error.message)
    }
    throw error
  }
})
