const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ts: 'video/mp2t',
}

export function streamContentType(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase() ?? ''
  return VIDEO_TYPES[extension] ?? 'application/octet-stream'
}

export function isVideoFile(path: string): boolean {
  return streamContentType(path).startsWith('video/')
}
