import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test as base, expect } from '@playwright/test'
import { E2E_ADMIN } from './auth'
import { type Stack, startStack } from './stack'

interface WorkerFixtures {
  freshInstance: boolean
  stack: Stack
  adminState: string | undefined
}

export const test = base.extend<object, WorkerFixtures>({
  freshInstance: [false, { scope: 'worker', option: true }],
  stack: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from its first parameter
    async ({}, use) => {
      const stack = await startStack()
      try {
        await use(stack)
      } finally {
        await stack.stop()
      }
    },
    { scope: 'worker' },
  ],
  adminState: [
    async ({ stack, freshInstance, playwright }, use) => {
      if (freshInstance) {
        await use(undefined)
        return
      }
      const api = await playwright.request.newContext({ baseURL: stack.origin })
      const created = await api.post('/auth/setup', { data: E2E_ADMIN, headers: { origin: stack.origin } })
      expect(created.status(), await created.text()).toBe(201)
      const path = join(stack.dir, 'admin.json')
      const state = await api.storageState()
      await api.dispose()
      writeFileSync(
        path,
        JSON.stringify({
          cookies: state.cookies,
          origins: [{ origin: stack.origin, localStorage: [{ name: 'airkino.language', value: 'en-US' }] }],
        }),
      )
      await use(path)
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ stack }, use) => use(stack.origin),
  storageState: async ({ adminState }, use) => use(adminState),
})

export { expect }
