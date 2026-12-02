import { hashPassword } from 'better-auth/crypto'

export interface PasswordlessUser {
  id: string
  name: string
  email: string | null
}

export interface IssuedPassword {
  userId: string
  name: string
  email: string
  password: string
}

/**
 * Gives each user a random initial password they must replace at their first sign-in, as a member
 * an administrator adds would have. Returns the SQL that stores the password hashes and the
 * plaintext passwords for the operator to hand out; the plaintext is never stored.
 */
export async function initialPasswords(
  users: PasswordlessUser[],
  now = Date.now(),
): Promise<{ statements: string[]; issued: IssuedPassword[] }> {
  const withoutEmail = users.filter((user) => !user.email)
  if (withoutEmail.length) {
    throw new Error(
      `These users have no email to sign in with; set one first: ${withoutEmail.map((user) => user.id).join(', ')}`,
    )
  }
  const statements: string[] = []
  const issued: IssuedPassword[] = []
  for (const user of users) {
    const password = randomPassword()
    statements.push(
      `INSERT INTO accounts (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES (${quote(crypto.randomUUID())}, ${quote(user.id)}, 'credential', ${quote(user.id)}, ${quote(await hashPassword(password))}, ${now}, ${now});`,
      `UPDATE users SET must_change_password = 1 WHERE id = ${quote(user.id)};`,
    )
    issued.push({ userId: user.id, name: user.name, email: user.email as string, password })
  }
  return { statements, issued }
}

/** Four groups of four lowercase letters (about 75 bits), easy to read out to someone. */
function randomPassword(): string {
  const letters = 'abcdefghijkmnpqrstuvwxyz'
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const chars = [...bytes].map((byte) => letters[byte % letters.length])
  return [0, 4, 8, 12].map((start) => chars.slice(start, start + 4).join('')).join('-')
}

function quote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}
