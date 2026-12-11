// Pure helpers of the subject choice of the Rematrícula form: what is offered, what is checked, its validation and its
// persistence per student and window. No React and no alias imports, so node --test can run them.

import { tEs, type Translate } from '../i18n/student/core.ts'
import type { CurriculumItem, Eligibility, ReenrollmentRequest } from './reenrollmentState.ts'

/** The codes of the offered regular and recursado subjects the student takes; pendientes are always included. */
export interface SubjectChoice {
  regular: string[]
  recursado: string[]
}

export type ChoiceKind = keyof SubjectChoice

type Offered = Pick<Eligibility, 'regular' | 'recursado'> & Partial<Pick<Eligibility, 'pending'>>

/** Same shape as `Storage`, so tests pass a map and a blocked storage reads like a missing one. */
export interface ChoiceStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

const KEY_PREFIX = 'sipad.student.reenrollment.choice'

function codesOf(items: Pick<CurriculumItem, 'code'>[]): string[] {
  return items.flatMap((item) => (item.code ? [item.code] : []))
}

export function defaultChoice(offered: Offered): SubjectChoice {
  return { regular: codesOf(offered.regular), recursado: codesOf(offered.recursado) }
}

export function sameChoice(a: SubjectChoice, b: SubjectChoice): boolean {
  return a.regular.join('\n') === b.regular.join('\n') && a.recursado.join('\n') === b.recursado.join('\n')
}

export function isDefaultChoice(choice: SubjectChoice, offered: Offered): boolean {
  return sameChoice(choice, defaultChoice(offered))
}

/** Checks or unchecks one subject; the result follows the offered order and the previous choice is not touched. */
export function toggleSubject(choice: SubjectChoice, kind: ChoiceKind, code: string, offered: Offered): SubjectChoice {
  const chosen = new Set(choice[kind])
  if (chosen.has(code)) chosen.delete(code)
  else chosen.add(code)
  return { ...choice, [kind]: codesOf(offered[kind]).filter((offeredCode) => chosen.has(offeredCode)) }
}

const isCodeList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

/** A stored or received choice reduced to the subjects still offered; anything that is not a choice reads as the default. */
export function normalizeChoice(stored: unknown, offered: Offered): SubjectChoice {
  const candidate = stored as Partial<Record<ChoiceKind, unknown>> | null
  if (typeof candidate !== 'object' || candidate === null || !isCodeList(candidate.regular) || !isCodeList(candidate.recursado)) {
    return defaultChoice(offered)
  }
  const keep = (kind: ChoiceKind) => codesOf(offered[kind]).filter((code) => (candidate[kind] as string[]).includes(code))
  return { regular: keep('regular'), recursado: keep('recursado') }
}

/** The choice a sent request holds (what Registro is reviewing): its snapshot of regular and recursado subjects. */
export function choiceFromRequest(request: Pick<ReenrollmentRequest, 'snapshot'>, offered: Offered): SubjectChoice {
  return normalizeChoice({ regular: codesOf(request.snapshot.regular), recursado: codesOf(request.snapshot.recursado) }, offered)
}

/** Why the choice cannot be sent: at least one regular or recursado subject is needed (when any is offered). */
export function choiceProblem(choice: SubjectChoice, offered: Offered, t: Translate = tEs): string | null {
  const offeredCount = offered.regular.length + offered.recursado.length
  return offeredCount > 0 && choice.regular.length + choice.recursado.length === 0 ? t('choice.atLeastOne') : null
}

export function choiceCounts(choice: SubjectChoice, offered: Offered) {
  return {
    regular: { chosen: choice.regular.length, offered: codesOf(offered.regular).length },
    recursado: { chosen: choice.recursado.length, offered: codesOf(offered.recursado).length },
    pending: offered.pending?.length ?? 0,
    total: choice.regular.length + choice.recursado.length,
  }
}

export function choiceStorageKey(studentId: number | undefined, windowId: number | undefined): string | null {
  return studentId === undefined || windowId === undefined ? null : `${KEY_PREFIX}.${studentId}.${windowId}`
}

export function readStoredChoice(storage: ChoiceStorage | undefined, key: string | null, offered: Offered): SubjectChoice {
  if (!storage || key === null) return defaultChoice(offered)
  try {
    const raw = storage.getItem(key)
    return raw === null ? defaultChoice(offered) : normalizeChoice(JSON.parse(raw), offered)
  } catch {
    return defaultChoice(offered)
  }
}

export function writeStoredChoice(storage: ChoiceStorage | undefined, key: string | null, choice: SubjectChoice): void {
  if (!storage || key === null) return
  try {
    storage.setItem(key, JSON.stringify(choice))
  } catch {
    // Blocked or full storage: the choice only lasts while the page is open.
  }
}

export function clearStoredChoice(storage: ChoiceStorage | undefined, key: string | null): void {
  if (!storage || key === null) return
  try {
    storage.removeItem(key)
  } catch {
    // Same as above: nothing to clean.
  }
}

/** The browser storage of this device, or undefined when the browser blocks it. */
export function browserChoiceStorage(): ChoiceStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
