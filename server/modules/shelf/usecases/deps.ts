import type { LibraryDeps } from '@server/modules/library'
import type { Shelf } from '../ports'

export type ShelfDeps = LibraryDeps & Shelf
