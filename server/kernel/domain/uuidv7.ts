const HEX = Array.from({ length: 256 }, (_, index) => index.toString(16).padStart(2, '0'))

/**
 * Generates an RFC 9562 UUIDv7 string using UTC millisecond epoch precision
 * and cryptographically random bits.
 */
export function generateUuidV7(nowMs = Date.now()): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)

  const timestamp = BigInt(Math.max(0, Math.trunc(nowMs)))
  bytes[0] = Number((timestamp >> 40n) & 0xffn)
  bytes[1] = Number((timestamp >> 32n) & 0xffn)
  bytes[2] = Number((timestamp >> 24n) & 0xffn)
  bytes[3] = Number((timestamp >> 16n) & 0xffn)
  bytes[4] = Number((timestamp >> 8n) & 0xffn)
  bytes[5] = Number(timestamp & 0xffn)

  // Version 7 (0111xxxx)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  // RFC 4122/9562 variant (10xxxxxx)
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  return (
    `${HEX[bytes[0]]}${HEX[bytes[1]]}${HEX[bytes[2]]}${HEX[bytes[3]]}-` +
    `${HEX[bytes[4]]}${HEX[bytes[5]]}-` +
    `${HEX[bytes[6]]}${HEX[bytes[7]]}-` +
    `${HEX[bytes[8]]}${HEX[bytes[9]]}-` +
    `${HEX[bytes[10]]}${HEX[bytes[11]]}${HEX[bytes[12]]}${HEX[bytes[13]]}${HEX[bytes[14]]}${HEX[bytes[15]]}`
  )
}
