/** Subject filter of the schedules screen, opened from the top-bar search (S4). */

const fold = (value: string): string => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()

/**
 * Blocks of one subject. Designations and the catalog do not always spell a subject alike, so the names are compared
 * without case or accents; an equal name wins, and only when none is equal do names that contain it count.
 */
export function filterBlocksBySubject<T extends { subject_name: string }>(blocks: T[], subject: string): T[] {
  const wanted = fold(subject)
  if (!wanted) return blocks
  const equal = blocks.filter((block) => fold(block.subject_name) === wanted)
  return equal.length ? equal : blocks.filter((block) => fold(block.subject_name).includes(wanted))
}
