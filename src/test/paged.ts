export function paged<T extends object>(body: T): T {
  const items = (body as { items?: unknown }).items
  if (!Array.isArray(items) || 'pagination' in body) return body
  const totalItems = items.length
  return {
    ...body,
    pagination: { page: 1, pageSize: Math.max(totalItems, 1), totalItems, totalPages: totalItems ? 1 : 0 },
  }
}
