export interface PageWindow {
  limit: number
  offset: number
}

export interface PageOf<T> {
  items: T[]
  total: number
}
