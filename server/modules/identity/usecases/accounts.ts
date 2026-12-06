import type { Accounts, NewAccount } from '../ports'

export class SamePasswordError extends Error {
  constructor() {
    super('The new password must differ from the current one.')
    this.name = 'SamePasswordError'
  }
}

/** The first visit to a fresh instance creates its administrator. */
export async function setUpFirstAdministrator(
  accounts: Accounts,
  account: NewAccount,
  headers: Headers,
): Promise<Headers | null> {
  return accounts.createFirstAdministrator(normalizeAccount(account), headers)
}

/** A member whose password an administrator chose replaces it with one only they know. */
export async function chooseOwnPassword(accounts: Accounts, userId: string, password: string): Promise<void> {
  if (!(await accounts.replacePassword(userId, password))) throw new SamePasswordError()
}

function normalizeAccount(account: NewAccount): NewAccount {
  return { name: account.name.trim(), email: account.email.trim().toLowerCase(), password: account.password }
}
