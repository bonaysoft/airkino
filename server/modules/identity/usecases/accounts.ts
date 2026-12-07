import type { Accounts, NewAccount } from '../ports'

export class SamePasswordError extends Error {
  constructor() {
    super('The new password must differ from the current one.')
    this.name = 'SamePasswordError'
  }
}

export async function setUpFirstAdministrator(
  accounts: Accounts,
  account: NewAccount,
  headers: Headers,
): Promise<Headers | null> {
  return accounts.createFirstAdministrator(normalizeAccount(account), headers)
}

export async function chooseOwnPassword(accounts: Accounts, userId: string, password: string): Promise<void> {
  if (!(await accounts.replacePassword(userId, password))) throw new SamePasswordError()
}

function normalizeAccount(account: NewAccount): NewAccount {
  return { name: account.name.trim(), email: account.email.trim().toLowerCase(), password: account.password }
}
