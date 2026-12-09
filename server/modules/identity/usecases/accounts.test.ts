import { describe, expect, it, vi } from 'vitest'
import { hashSecret } from '../domain/credentials'
import type { Accounts } from '../ports'
import { chooseOwnPassword, SamePasswordError, setUpFirstAdministrator } from './accounts'

function fakeAccounts(overrides: Partial<Accounts> = {}): Accounts {
  return {
    passwordResetByEmail: false,
    handle: vi.fn(),
    getSession: vi.fn(),
    setupRequired: vi.fn(),
    createFirstAdministrator: vi.fn(async () => new Headers({ 'set-cookie': 'session=1' })),
    createMember: vi.fn(async () => 'member-1'),
    signIn: vi.fn(async () => new Headers({ 'set-cookie': 'session=1' })),
    replacePassword: vi.fn(async () => true),
    ...overrides,
  }
}

describe('account usecases', () => {
  it('creates the first administrator with a trimmed name and a lowercase email', async () => {
    const accounts = fakeAccounts()
    const headers = new Headers()

    await setUpFirstAdministrator(
      accounts,
      { name: ' Saltbo ', email: ' Admin@Example.TEST ', password: ' keep spaces ' },
      headers,
    )

    expect(accounts.createFirstAdministrator).toHaveBeenCalledWith(
      { name: 'Saltbo', email: 'admin@example.test', password: ' keep spaces ' },
      headers,
    )
  })

  it('passes through that the instance already has an administrator', async () => {
    const accounts = fakeAccounts({ createFirstAdministrator: vi.fn(async () => null) })
    await expect(
      setUpFirstAdministrator(accounts, { name: 'A', email: 'a@b.test', password: 'password-1' }, new Headers()),
    ).resolves.toBeNull()
  })

  it('refuses a chosen password equal to the initial one', async () => {
    const accounts = fakeAccounts({ replacePassword: vi.fn(async () => false) })
    await expect(chooseOwnPassword(accounts, 'user-1', 'initial-pass')).rejects.toBeInstanceOf(SamePasswordError)
  })

  it('replaces the initial password with the chosen one', async () => {
    const accounts = fakeAccounts()
    await chooseOwnPassword(accounts, 'user-1', 'only-mine-42')
    expect(accounts.replacePassword).toHaveBeenCalledWith('user-1', 'only-mine-42')
  })

  it('hashes secrets as unpadded base64url SHA-256', async () => {
    expect(await hashSecret('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0')
  })
})
