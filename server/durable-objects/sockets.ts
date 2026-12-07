export function closeUnlessClosed(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason)
  } catch {}
}

export function sendUnlessGone(ws: WebSocket, frame: string): boolean {
  try {
    ws.send(frame)
    return true
  } catch {
    return false
  }
}
