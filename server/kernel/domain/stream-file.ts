// What a file in a download is served as, from its name: read by the downloads that stream it and
// by the pages that pick a video out of a torrent.

const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ts: 'video/mp2t',
}

/** The media type a file is served as, from its extension. */
export function streamContentType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return VIDEO_TYPES[extension] ?? 'application/octet-stream'
}

export function isVideoFile(path: string): boolean {
  return streamContentType(path).startsWith('video/')
}
