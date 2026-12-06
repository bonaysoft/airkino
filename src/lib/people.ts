import type { PersonCredit } from '@shared/types/metadata'

type Translate = (key: string, options?: Record<string, unknown>) => string

const DEPARTMENT_KEYS: Record<string, string> = {
  Acting: 'personDepartmentActing',
  Directing: 'personDepartmentDirecting',
  Writing: 'personDepartmentWriting',
  Production: 'personDepartmentProduction',
}

/** A person's department as TMDB names it (Acting, Directing, …), in the reader's language. */
export function departmentLabel(department: string | null, t: Translate): string | null {
  if (!department) return null
  const key = DEPARTMENT_KEYS[department]
  return key ? t(key) : department
}

export type PersonCreditTab = 'directed' | 'acted'
export type PersonCreditSort = 'year' | 'popular'

/** A person's credits split into what they directed and what they acted in. */
export function splitPersonCredits(credits: readonly PersonCredit[]): Record<PersonCreditTab, PersonCredit[]> {
  return {
    directed: credits.filter((credit) => credit.kind === 'crew'),
    acted: credits.filter((credit) => credit.kind === 'cast'),
  }
}

/**
 * The tab a person page opens on: Directed for someone known for directing who directed
 * something, otherwise Acted when they acted in anything.
 */
export function defaultPersonTab(
  department: string | null,
  split: Record<PersonCreditTab, PersonCredit[]>,
): PersonCreditTab {
  if (split.directed.length > 0 && (department === 'Directing' || split.acted.length === 0)) return 'directed'
  return 'acted'
}

/** Newest first, with undated titles last; the API's order is most popular first. */
export function sortPersonCredits(credits: readonly PersonCredit[], sort: PersonCreditSort): PersonCredit[] {
  if (sort === 'popular') return [...credits]
  return [...credits].sort((a, b) => (b.media.releaseYear ?? '').localeCompare(a.media.releaseYear ?? '') || 0)
}
