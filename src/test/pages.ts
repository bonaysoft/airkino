export function pageOf<T>(items: T[], extra: object = {}) {
  return {
    ...extra,
    items,
    pagination: { page: 1, pageSize: 20, totalItems: items.length, totalPages: items.length ? 1 : 0 },
  }
}

export function withPage<T>(body: { items: T[] }) {
  return pageOf(body.items, body)
}
