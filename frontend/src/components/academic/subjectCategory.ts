// Pure helpers of the subject category (troncal / complementaria) the intensive courses depend on.
// No React and no alias imports, so they run under node --test.

import type { SubjectCategory } from '../../api/types.ts'

/** The value of the «unclassified» option of the category select; a select cannot hold an empty value. */
export const UNCLASSIFIED = 'none'

export const CATEGORY_LABEL: Record<SubjectCategory, string> = { troncal: 'Troncal', complementaria: 'Complementaria' }
export const UNCLASSIFIED_LABEL = 'Sin clasificar'

export const CATEGORY_OPTIONS = [
  { value: UNCLASSIFIED, label: UNCLASSIFIED_LABEL },
  { value: 'troncal', label: CATEGORY_LABEL.troncal },
  { value: 'complementaria', label: CATEGORY_LABEL.complementaria },
] as const

export function categoryLabel(category: SubjectCategory | null | undefined): string {
  return category ? CATEGORY_LABEL[category] : UNCLASSIFIED_LABEL
}

/** The select value of a subject's category. */
export function categoryToForm(category: SubjectCategory | null | undefined): string {
  return category ?? UNCLASSIFIED
}

/** The API value of the select: «Sin clasificar» (or anything unknown) clears the category. */
export function categoryFromForm(value: string | undefined): SubjectCategory | null {
  return value === 'troncal' || value === 'complementaria' ? value : null
}

export interface PickerSubject {
  value: string
  label: string
  /** An unclassified subject cannot be opened as an intensive course until an administrator classifies it. */
  disabled: boolean
}

/** A subject of the «open course» picker: its category in the label, and unclassified ones marked as not selectable. */
export function pickerSubject(code: string, name: string, category: SubjectCategory | null | undefined): PickerSubject {
  const base = `${code} · ${name}`
  return category
    ? { value: code, label: `${base} — ${CATEGORY_LABEL[category]}`, disabled: false }
    : { value: code, label: `${base} — ${UNCLASSIFIED_LABEL} (no se puede abrir)`, disabled: true }
}

export const CLASSIFY_HINT = 'Las materias sin clasificar no se pueden abrir como curso intensivo. Clasificalas como troncal o complementaria en Gestión académica → Asignaturas.'

/** Why the course cannot be opened for the chosen subject, or null when it can (or nothing is chosen yet). */
export function unclassifiedProblem(code: string, categories: ReadonlyMap<string, SubjectCategory | null>): string | null {
  if (!code || !categories.has(code) || categories.get(code)) return null
  return `La materia ${code} no tiene categoría. Clasificala como troncal o complementaria en Gestión académica antes de abrir el curso.`
}
