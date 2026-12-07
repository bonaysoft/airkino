import { describe, expect, it } from 'vitest'
import { BodyTooLargeError, readBoundedBody } from './bounded-body'

function streamed(parts: string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part))
        controller.close()
      },
    }),
  )
}

describe('readBoundedBody', () => {
  it('joins the chunks of a body within the limit', async () => {
    const bytes = await readBoundedBody(streamed(['ab', 'cd']), 4)
    expect(new TextDecoder().decode(bytes)).toBe('abcd')
  })

  it('refuses a body that declares more than the limit before reading it', async () => {
    const response = new Response('abc', { headers: { 'Content-Length': '5' } })
    await expect(readBoundedBody(response, 4)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('refuses an empty answer that declares more than the limit', async () => {
    const response = new Response(null, { headers: { 'Content-Length': '5' } })
    await expect(readBoundedBody(response, 4)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('reads a body that declares exactly the limit', async () => {
    const response = new Response('abcd', { headers: { 'Content-Length': '4' } })
    expect(new TextDecoder().decode(await readBoundedBody(response, 4))).toBe('abcd')
  })

  it('stops reading a body that grows past the limit without declaring its length', async () => {
    await expect(readBoundedBody(streamed(['ab', 'cde']), 4)).rejects.toBeInstanceOf(BodyTooLargeError)
  })

  it('reads an empty answer as no bytes', async () => {
    expect((await readBoundedBody(new Response(null), 4)).byteLength).toBe(0)
  })
})
