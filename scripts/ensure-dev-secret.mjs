import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const file = '.dev.vars'
const contents = existsSync(file) ? readFileSync(file, 'utf8') : ''

function hasSecret(text) {
  return text.split(/\r?\n/).some((line) => {
    if (!line.startsWith('CRYPTO_SECRET=')) return false
    return line.slice('CRYPTO_SECRET='.length).trim().replace(/^["']|["']$/g, '') !== ''
  })
}

if (hasSecret(contents)) process.exit(0)

const secret = randomBytes(32).toString('hex')
appendFileSync(file, `${contents && !contents.endsWith('\n') ? '\n' : ''}CRYPTO_SECRET=${secret}\n`, { mode: 0o600 })
console.log('Wrote a local CRYPTO_SECRET to .dev.vars; the instance signs sessions and seals credentials with it.')
