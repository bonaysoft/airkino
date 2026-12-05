export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    /** The problem details body (RFC 9457), with any extension members. */
    public readonly problem?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  /** The problem type's last segment, such as `request-quota-exceeded`. */
  get problemType(): string | undefined {
    const type = this.problem?.type
    return typeof type === 'string' ? type.split('/').pop() : undefined
  }
}

async function apiError(response: Response, fallbackMessage: string): Promise<ApiError> {
  try {
    const payload = (await response.clone().json()) as { detail?: string; error?: string; code?: string }
    return new ApiError(
      payload.detail || payload.error || fallbackMessage,
      response.status,
      payload.code,
      payload as Record<string, unknown>,
    )
  } catch {
    return new ApiError(fallbackMessage, response.status)
  }
}

export async function apiResponse(path: string, fallbackMessage: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
    },
  })

  if (!response.ok) {
    throw await apiError(response, fallbackMessage)
  }

  return response
}

export async function apiRequest<T>(path: string, fallbackMessage: string, init?: RequestInit): Promise<T> {
  const response = await apiResponse(path, fallbackMessage, init)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export interface ApiPage<T> {
  items: T[]
  degraded?: boolean
  pagination: { page: number; pageSize: number; totalItems?: number; totalPages?: number }
}

export async function apiResourcePage<T>(path: string, message: string) {
  const response = await apiRequest<ApiPage<T>>(path, message)
  return {
    results: response.items,
    ...(response.degraded !== undefined && { degraded: response.degraded }),
    page: response.pagination.page,
    totalPages:
      response.pagination.totalPages ??
      response.pagination.page + Number(response.items.length === response.pagination.pageSize),
    totalResults:
      response.pagination.totalItems ??
      (response.pagination.page - 1) * response.pagination.pageSize + response.items.length,
  }
}

export function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const value = search.toString()
  return value ? `?${value}` : ''
}

export function jsonBody(input: unknown): RequestInit {
  return {
    method: 'POST',
    body: JSON.stringify(input),
  }
}

export function mergePatch(input: unknown): RequestInit {
  return {
    method: 'PATCH',
    body: JSON.stringify(input),
    headers: { 'content-type': 'application/merge-patch+json' },
  }
}
