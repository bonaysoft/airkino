// What the shelf use cases are given: the shelf's own ports and the library's deps, since the shelf
// uses the library (ADR 0025) and keeps a member's state on its items.
import type { LibraryDeps } from '@server/modules/library'
import type { Shelf } from '../ports'

export type ShelfDeps = LibraryDeps & Shelf
