export function onePage(totalItems: number) {
  return { page: 1, pageSize: totalItems, totalItems, totalPages: totalItems ? 1 : 0 }
}
