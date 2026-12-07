export function onePage(totalItems: number) {
  return { page: 1, pageSize: totalItems, totalItems, totalPages: 1 }
}
