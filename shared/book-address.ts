import { buildMediaKey, parseMediaKey } from './media-key'

const OPEN_LIBRARY_WORK = /^OL[0-9]+W$/
const DOUBAN_ID = /^[1-9][0-9]{0,15}$/

export function toIsbn13(value: string): string | null {
  const isbn = value.replace(/[\s-]+/g, '').toUpperCase()
  if (/^97[89][0-9]{10}$/.test(isbn)) return isbn13CheckDigit(isbn.slice(0, 12)) === isbn[12] ? isbn : null
  if (!/^[0-9]{9}[0-9X]$/.test(isbn)) return null
  const sum = [...isbn].reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0)
  if (sum % 11 !== 0) return null
  const body = `978${isbn.slice(0, 9)}`
  return `${body}${isbn13CheckDigit(body)}`
}

function isbn13CheckDigit(body: string): string {
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3), 0)
  return String((10 - (sum % 10)) % 10)
}

export function bookKeyFromAddress(address: string): string | null {
  if (OPEN_LIBRARY_WORK.test(address))
    return buildMediaKey({ provider: 'openlibrary', resourceType: 'work', id: address })
  const douban = address.match(/^douban-(.+)$/)?.[1]
  if (douban !== undefined) {
    return DOUBAN_ID.test(douban) ? buildMediaKey({ provider: 'doubanbook', resourceType: 'book', id: douban }) : null
  }
  const isbn = toIsbn13(address)
  return isbn ? buildMediaKey({ provider: 'isbn', resourceType: 'book', id: isbn }) : null
}

export function bookAddress(mediaKey: string): string | null {
  const parts = parseMediaKey(mediaKey)
  if (parts?.provider === 'openlibrary' && parts.resourceType === 'work' && OPEN_LIBRARY_WORK.test(parts.id)) {
    return parts.id
  }
  if (parts?.provider === 'doubanbook' && parts.resourceType === 'book' && DOUBAN_ID.test(parts.id)) {
    return `douban-${parts.id}`
  }
  if (parts?.provider === 'isbn' && parts.resourceType === 'book') return toIsbn13(parts.id)
  return null
}

export function isBookMediaKey(mediaKey: string): boolean {
  const address = bookAddress(mediaKey)
  return address !== null && bookKeyFromAddress(address) === mediaKey
}

const OPEN_LIBRARY_AUTHOR = /^OL[0-9]+A$/

export function parseBookAuthorId(id: string): { source: 'openlibrary' | 'douban'; id: string } | null {
  if (OPEN_LIBRARY_AUTHOR.test(id)) return { source: 'openlibrary', id }
  const douban = id.match(/^douban-(.+)$/)?.[1]
  return douban !== undefined && DOUBAN_ID.test(douban) ? { source: 'douban', id: douban } : null
}

export function bookAuthorKey(id: string): string | null {
  const author = parseBookAuthorId(id)
  if (!author) return null
  return author.source === 'openlibrary'
    ? buildMediaKey({ provider: 'openlibrary', resourceType: 'author', id: author.id })
    : buildMediaKey({ provider: 'doubanbook', resourceType: 'author', id: author.id })
}

export function bookAuthorIdFromKey(mediaKey: string): string | null {
  const parts = parseMediaKey(mediaKey)
  if (parts?.resourceType !== 'author') return null
  const id = parts.provider === 'openlibrary' ? parts.id : parts.provider === 'doubanbook' ? `douban-${parts.id}` : null
  return id && bookAuthorKey(id) === mediaKey ? id : null
}
