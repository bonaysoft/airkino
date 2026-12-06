import { zValidator } from '@hono/zod-validator'
import { problem, requireMergePatch } from '@server/kernel/http'
import { MemberSelfChangeError, removeMember } from '@server/modules/identity'
import { MAX_WEEKLY_QUOTA } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import { getMember, listMembers, updateMember } from '../usecases/members'
import type { RequestsEnv } from './env'

const memberParamsSchema = z.object({ userId: z.string().trim().min(1).max(200) })
const quota = z.number().int().min(0).max(MAX_WEEKLY_QUOTA).nullable()
const memberPatchSchema = z
  .object({
    autoApprove: z.boolean().optional(),
    weeklyQuotas: z
      .object({ movie: quota.optional(), tv: quota.optional(), music: quota.optional(), book: quota.optional() })
      .strict()
      .optional(),
    role: z.enum(['admin', 'user']).optional(),
  })
  .strict()

/** Admin › Users: the library's members, their request policy and role (G8, G13). */
export function registerMemberRoutes(routes: Hono<RequestsEnv>) {
  routes.get('/members', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json({ items: await listMembers(c.get('deps'), Date.now()) })
  })

  routes.get('/members/:userId', zValidator('param', memberParamsSchema), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getMember(c.get('deps'), c.req.valid('param').userId, Date.now()))
  })

  routes.patch(
    '/members/:userId',
    zValidator('param', memberParamsSchema),
    zValidator('json', memberPatchSchema),
    async (c) => {
      const unsupported = requireMergePatch(c)
      if (unsupported) return unsupported
      try {
        const { userId } = c.req.valid('param')
        const patch = c.req.valid('json')
        const weeklyQuotas = patch.weeklyQuotas
          ? Object.fromEntries(Object.entries(patch.weeklyQuotas).filter(([, value]) => value !== undefined))
          : undefined
        return c.json(
          await updateMember(
            c.get('deps'),
            c.get('principal').userId,
            userId,
            { ...patch, ...(weeklyQuotas ? { weeklyQuotas } : {}) },
            Date.now(),
          ),
        )
      } catch (error) {
        if (error instanceof MemberSelfChangeError) {
          return problem(c, 409, 'member-change-refused', 'The member cannot be changed this way', error.message)
        }
        throw error
      }
    },
  )

  routes.delete('/members/:userId', zValidator('param', memberParamsSchema), async (c) => {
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
}
