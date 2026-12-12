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

type Offered = Pick<Eligibility, 'regular' | 'recursado'> & Partial<Pick<Eligibility, 'pending'>> & {
  /** The limit the server states; absent means the usual one. */
  max_subjects?: number
}

/** Regular + recursado + pendiente subjects one request holds (the server refuses more). */
export const MAX_SUBJECTS = 10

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

const maxOf = (offered: Offered): number => offered.max_subjects ?? MAX_SUBJECTS

/** Subjects of a request nobody unchecks: the pendientes and the regular ones without a code (they go with the group). */
const fixedCount = (offered: Offered): number => (offered.pending?.length ?? 0) + offered.regular.filter((item) => !item.code).length

/**
 * Every offered regular and recursado subject, up to the limit: the pendientes always stay, then the regular subjects and
 * after them the recursado ones fill what is left, each in curriculum order (the order offered), as the server does.
 */
export function defaultChoice(offered: Offered): SubjectChoice {
  let room = Math.max(0, maxOf(offered) - fixedCount(offered))
  const take = (codes: string[]) => {
    const taken = codes.slice(0, room)
    room -= taken.length
    return taken
  }
  const regular = take(codesOf(offered.regular))
  return { regular, recursado: take(codesOf(offered.recursado)) }
}

/** The offered subjects alone are more than the limit allows, so the default choice leaves some unchecked. */
export function defaultIsCapped(offered: Offered): boolean {
  return codesOf(offered.regular).length + codesOf(offered.recursado).length + fixedCount(offered) > maxOf(offered)
}

/** The request holds more subjects than the limit allows. */
export function exceedsLimit(choice: SubjectChoice, offered: Offered): boolean {
  return choiceCounts(choice, offered).total > maxOf(offered)
}

export function sameChoice(a: SubjectChoice, b: SubjectChoice): boolean {
  return a.regular.join('\n') === b.regular.join('\n') && a.recursado.join('\n') === b.recursado.join('\n')
}

export function isDefaultChoice(choice: SubjectChoice, offered: Offered): boolean {
  return sameChoice(choice, defaultChoice(offered))
}

/** Why checking this subject is refused (the request would go over the limit); null when it can be toggled. Unchecking is always allowed. */
export function choiceLimitProblem(choice: SubjectChoice, kind: ChoiceKind, code: string, offered: Offered, t: Translate = tEs): string | null {
  if (choice[kind].includes(code)) return null
  const { total, max } = choiceCounts(choice, offered)
  return total + 1 > max ? t('choice.max', { max, n: total + 1 - max }) : null
}

/** Checks or unchecks one subject; the result follows the offered order and the previous choice is not touched. Going over the limit returns the same choice. */
export function toggleSubject(choice: SubjectChoice, kind: ChoiceKind, code: string, offered: Offered): SubjectChoice {
  if (choiceLimitProblem(choice, kind, code, offered) !== null) return choice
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

/**
 * Why the choice cannot be sent: at least one regular or recursado subject is needed (when any is offered) and the request
 * holds at most the limit of subjects, pendientes included.
 */
export function choiceProblem(choice: SubjectChoice, offered: Offered, t: Translate = tEs): string | null {
  const offeredCount = offered.regular.length + offered.recursado.length
  if (offeredCount > 0 && choice.regular.length + choice.recursado.length === 0) return t('choice.atLeastOne')
  const { total, max } = choiceCounts(choice, offered)
  return total > max ? t('choice.max', { max, n: total - max }) : null
}

/** What the form says: how many are taken per group, and how many of the limit (pendientes and codeless regular subjects included) are used. */
export function choiceCounts(choice: SubjectChoice, offered: Offered) {
  const max = maxOf(offered)
  const total = choice.regular.length + choice.recursado.length + fixedCount(offered)
  return {
    regular: { chosen: choice.regular.length, offered: codesOf(offered.regular).length },
    recursado: { chosen: choice.recursado.length, offered: codesOf(offered.recursado).length },
    pending: offered.pending?.length ?? 0,
    total,
    max,
    remaining: Math.max(0, max - total),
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
