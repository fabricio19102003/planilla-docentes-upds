// Student-facing labels of codes the staff screens also use (status codes, shifts, weekdays...). The staff helpers keep
// their Spanish output; the student portal maps the same codes to dictionary keys here. Pure: runs under node --test.

import { tEs, type MessageKey, type Translate } from '../../i18n/student/core.ts'
import { formatImportTime, type GroupBlock, type PaymentSummary, type RequestItem } from '../../lib/reenrollmentState.ts'
import type { RecordStatus } from '../../lib/academicRecordsState.ts'

const SHIFTS = ['M', 'T', 'N'] as const
type ShiftCode = (typeof SHIFTS)[number]
const isShift = (shift: string): shift is ShiftCode => (SHIFTS as readonly string[]).includes(shift)

/** «Mañana» / «Tarde» / «Noche», or the raw code when unknown. */
export function shiftName(shift: string, t: Translate = tEs): string {
  return isShift(shift) ? t(`shift.${shift}`) : shift
}

/** «Turno mañana» for the group cards. */
export function shiftTurno(shift: string, t: Translate = tEs): string {
  return isShift(shift) ? t(`shiftTurno.${shift}`) : t('shiftTurno.other', { shift })
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
type Weekday = (typeof WEEKDAYS)[number]
const isWeekday = (weekday: string): weekday is Weekday => (WEEKDAYS as readonly string[]).includes(weekday)

/** «lunes» (the backend stores English lowercase weekdays). */
export function weekdayName(weekday: string, t: Translate = tEs): string {
  return isWeekday(weekday) ? t(`weekday.${weekday}`) : weekday
}

/** «Lunes». */
export function weekdayTitle(weekday: string, t: Translate = tEs): string {
  return isWeekday(weekday) ? t(`weekdayCap.${weekday}`) : weekday
}

/** «lunes 08:00–10:00». */
export function blockLine(block: Pick<GroupBlock, 'weekday' | 'start_time' | 'end_time'>, t: Translate = tEs): string {
  return `${weekdayName(block.weekday, t)} ${block.start_time}–${block.end_time}`
}

/** «Sin beca» / «Beca Desafío» / «Beca Fundador» from the category code, so Portuguese does not show the stored Spanish label. */
export function scholarshipName(category: 'fundador' | 'desafio' | 'sin_beca', t: Translate = tEs): string {
  return t(`scholarship.${category}`)
}

export function recordStatusLabel(status: RecordStatus, t: Translate = tEs): string {
  return t(`record.${status}`)
}

export function requestStatusLabel(status: 'pendiente' | 'realizada' | 'observada' | 'anulada', t: Translate = tEs): string {
  return t(`request.${status}`)
}

/** «Verano 2027»; a code that is not VER/INV + year stays as it is. */
export function termName(code: string, t: Translate = tEs): string {
  const match = /^(VER|INV)\/([0-9]{4})$/.exec(code)
  if (!match) return code
  return t(match[1] === 'VER' ? 'term.summer' : 'term.winter', { year: match[2] })
}

const COURSE_STATUS_KEYS: Record<string, MessageKey> = {
  outline: 'courseStatus.closed', success: 'courseStatus.open', info: 'courseStatus.scheduled', warning: 'courseStatus.expired',
  error: 'courseStatus.cancelled',
}

/** Student label of a course status, from the badge variant `courseStatus()` already derives. */
export function courseStatusLabel(variant: string, t: Translate = tEs): string {
  return t(COURSE_STATUS_KEYS[variant] ?? 'courseStatus.closed')
}

export function priceNote(isFinal: boolean, t: Translate = tEs): string {
  return t(isFinal ? 'price.final' : 'price.estimate')
}

export function priceLabel(price: { amount: number; is_final: boolean }, formatAmount: (amount: number) => string, t: Translate = tEs): string {
  return t(price.is_final ? 'price.labelFinal' : 'price.labelEstimate', { amount: formatAmount(price.amount) })
}

export function activityName(activity: 'theory' | 'practice', t: Translate = tEs): string {
  return t(activity === 'practice' ? 'activity.practice' : 'activity.theory')
}

export type SourceVariant = 'success' | 'warning' | 'info'

export function sourceLabel(source: string, t: Translate = tEs): { label: string; variant: SourceVariant } | null {
  if (source === 'recursado') return { label: t('source.recursado'), variant: 'warning' }
  if (source === 'pendiente') return { label: t('source.pendiente'), variant: 'info' }
  if (source === 'intensivo') return { label: t('source.intensivo'), variant: 'success' }
  return null
}

export function teacherName(name: string | null, t: Translate = tEs): string {
  return name ?? t('teacher.unassigned')
}

/** «Vigente desde 05/01/2027» for the earliest publication that has not taken effect yet. */
export function upcomingText(entries: { is_upcoming: boolean; effective_from: string }[], t: Translate = tEs): string | null {
  const dates = entries.filter((entry) => entry.is_upcoming).map((entry) => entry.effective_from).sort()
  if (dates.length === 0) return null
  const [year, month, day] = dates[0].split('-')
  return t('schedule.upcoming', { date: `${day}/${month}/${year}` })
}

export interface StudentPaymentText {
  tone: 'ok' | 'bad' | 'neutral'
  title: string
  reasons: string[]
  updated: string
}

/** What the student reads about their own payment (the reasons come from the API as written). */
export function paymentText(payment: PaymentSummary, t: Translate = tEs): StudentPaymentText {
  const updated = payment.last_import_at ? t('pay.lastImport', { date: formatImportTime(payment.last_import_at) }) : t('pay.noImport')
  if (payment.status === 'al_dia') return { tone: 'ok', title: t('pay.ok'), reasons: [], updated }
  if (payment.status === 'no_al_dia') return { tone: 'bad', title: t('pay.bad'), reasons: payment.reasons, updated }
  return { tone: 'neutral', title: t('pay.neutral'), reasons: [], updated }
}

export function blockedRequirementText(subject: { missing: string[] }, t: Translate = tEs): string {
  return t('blocked.requires', { list: subject.missing.join(', ') })
}

export function itemGroupText(item: Pick<RequestItem, 'group'>, t: Translate = tEs): string {
  if (!item.group) return t('item.unassigned')
  return `${item.group.code} · ${shiftName(item.group.shift, t)}`
}

export function itemScheduleText(item: Pick<RequestItem, 'group'>, t: Translate = tEs): string[] {
  if (!item.group) return [t('item.scheduleTbd')]
  if (item.group.blocks.length === 0) return [t('item.schedulePublishing')]
  return item.group.blocks.map((block) => blockLine(block, t))
}
