/** Pure paging of a list that is already in memory (the planilla detail); the other lists page on the server. */

export interface PageOf<T> {
  items: T[]
  page: number
  totalPages: number
  total: number
}

/** The page is clamped, so a filter that shrinks the list never leaves an empty page behind. */
export function pageOf<T>(list: readonly T[], page: number, perPage: number): PageOf<T> {
  const totalPages = Math.max(1, Math.ceil(list.length / perPage))
  const chosen = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages)
  return { items: list.slice((chosen - 1) * perPage, chosen * perPage), page: chosen, totalPages, total: list.length }
}
