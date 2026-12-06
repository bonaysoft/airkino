// A member's liked songs are a playlist of the catalog that every Jellyfin client shows.

/**
 * The id of a member's liked songs list, the same every time, so nothing records which list it
 * is: a name-based UUID (version 5) of the member, without dashes as the catalog's ids are.
 */
export async function likedSongsListId(userId: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`airkino:liked-songs:${userId}`)),
  ).slice(0, 16)
  digest[6] = ((digest[6] as number) & 0x0f) | 0x50
  digest[8] = ((digest[8] as number) & 0x3f) | 0x80
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
