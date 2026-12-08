const SEMVER_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/u

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '')
}

export function parseSemver(raw: string): [number, number, number] | null {
  const match = SEMVER_PATTERN.exec(raw.trim())
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isNewerVersion(current: string, latest: string): boolean {
  const a = parseSemver(current)
  const b = parseSemver(latest)
  if (!a || !b) return false
  return (b[0] - a[0] || b[1] - a[1] || b[2] - a[2]) > 0
}
