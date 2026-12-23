// Pure helpers behind the docente portal screens: Inicio, Planilla del mes and Mi asistencia.
// Nothing here touches React or the network, so the rules can be checked with node --test.
import type { BillingHistoryInfo } from '../api/types.ts'
import { invoiceInstruction, RETENTION_LETTER_PATH } from './billingInvoice.ts'

const MONTH_WORDS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]
const MONTH_ABBREVIATIONS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const WEEKDAY_ABBREVIATIONS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const BOLIVIA_TIME_ZONE = 'America/La_Paz'
const CORTE_END_DAY = 20

export const PROVISIONAL_NOTICE = 'Provisional: puede cambiar hasta que se publique la planilla'

export type PortalTone = 'primary' | 'success' | 'warning' | 'destructive' | 'info' | 'neutral'

// ─── Formatting ──────────────────────────────────────────────────────────────

export function monthWord(month: number): string {
  return MONTH_WORDS[month - 1] ?? String(month)
}

export function monthTitle(month: number): string {
  const word = monthWord(month)
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`
}

export function formatBs(value: number): string {
  return `Bs ${value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatHours(value: number): string {
  return `${value} h`
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})/

/** "2026-11-03" → "3/Nov". */
export function formatDayMonth(value: string | null | undefined): string {
  const match = value ? DATE_ONLY.exec(value) : null
  if (!match) return '—'
  const month = Number(match[2])
  const abbreviation = MONTH_ABBREVIATIONS[month - 1]
  return abbreviation ? `${Number(match[3])}/${abbreviation}` : '—'
}

/** "Mar 3/Nov" for attendance rows. */
export function formatWeekdayDate(value: string): string {
  const match = DATE_ONLY.exec(value)
  if (!match) return value
  const weekday = WEEKDAY_ABBREVIATIONS[new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).getUTCDay()]
  return `${weekday} ${formatDayMonth(value)}`
}

const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/
const boliviaDay = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: BOLIVIA_TIME_ZONE,
})

/** The day a publication happened ("3/Nov"). A timestamp without zone is already server-local. */
export function formatPublishedDate(publishedAt: string | null | undefined): string | null {
  if (!publishedAt) return null
  if (!HAS_TIME_ZONE.test(publishedAt)) {
    const label = formatDayMonth(publishedAt)
    return label === '—' ? null : label
  }
  const instant = new Date(publishedAt)
  if (Number.isNaN(instant.getTime())) return null
  return formatDayMonth(boliviaDay.format(instant))
}

/** "21/Sep al 20/Oct". */
export function corteLabel(start: string | null | undefined, end: string | null | undefined): string | null {
  if (!start || !end) return null
  return `${formatDayMonth(start)} al ${formatDayMonth(end)}`
}

// ─── Published payroll months ────────────────────────────────────────────────

export interface PublishedMonth {
  key: string
  month: number
  year: number
  monthName: string
  publishedAt: string | null
  regular: BillingHistoryInfo | null
  practice: BillingHistoryInfo | null
  /** At least one of its entries carries amounts. Published months without detail only show a notice. */
  available: boolean
  startDate: string | null
  endDate: string | null
  hours: number | null
  gross: number | null
  retention: number | null
  net: number | null
  hasRetention: boolean
  hasAdjustment: boolean
}

function hasAmounts(entry: BillingHistoryInfo): boolean {
  return entry.data_status === 'available' && entry.net_payment !== null && entry.gross_payment !== null
}

function sum(entries: BillingHistoryInfo[], pick: (entry: BillingHistoryInfo) => number | null): number {
  return entries.reduce((total, entry) => total + (pick(entry) ?? 0), 0)
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Theory and practice entries of the same month become one month, newest first. */
export function groupPublishedMonths(history: BillingHistoryInfo[]): PublishedMonth[] {
  const byKey = new Map<string, BillingHistoryInfo[]>()
  for (const entry of history) {
    const key = `${entry.year}-${entry.month}`
    byKey.set(key, [...(byKey.get(key) ?? []), entry])
  }

  const months = [...byKey.entries()].map(([key, entries]): PublishedMonth => {
    const first = entries[0]
    const regular = entries.find((entry) => entry.planilla_type !== 'practice') ?? null
    const practice = entries.find((entry) => entry.planilla_type === 'practice') ?? null
    const withAmounts = entries.filter(hasAmounts)
    const available = withAmounts.length > 0
    const dated = [regular, practice].find((entry) => entry?.start_date && entry.end_date) ?? null
    const published = entries.map((entry) => entry.published_at).filter((value): value is string => Boolean(value)).sort()
    return {
      key,
      month: first.month,
      year: first.year,
      monthName: first.month_name,
      publishedAt: published[0] ?? null,
      regular,
      practice,
      available,
      startDate: dated?.start_date ?? null,
      endDate: dated?.end_date ?? null,
      hours: available ? sum(withAmounts, (entry) => entry.total_hours) : null,
      gross: available ? round2(sum(withAmounts, (entry) => entry.gross_payment)) : null,
      retention: available ? round2(sum(withAmounts, (entry) => entry.retention_amount)) : null,
      net: available ? round2(sum(withAmounts, (entry) => entry.net_payment)) : null,
      hasRetention: withAmounts.some((entry) => Boolean(entry.has_retention) || (entry.retention_amount ?? 0) > 0),
      hasAdjustment: withAmounts.some((entry) => entry.has_admin_override),
    }
  })

  return months.sort((a, b) => b.year - a.year || b.month - a.month)
}

export function latestPublishedMonth(months: PublishedMonth[]): PublishedMonth | null {
  return months[0] ?? null
}

export interface MonthDelta {
  previous: PublishedMonth
  diff: number
}

/** Net of the month against the closest older published month that has amounts. */
export function previousMonthDelta(months: PublishedMonth[], current: PublishedMonth): MonthDelta | null {
  if (current.net === null) return null
  const previous = months.find(
    (month) => month.net !== null && (month.year < current.year || (month.year === current.year && month.month < current.month)),
  )
  if (!previous || previous.net === null) return null
  return { previous, diff: round2(current.net - previous.net) }
}

export function deltaSentence(delta: { diff: number; previous: Pick<PublishedMonth, 'monthName'> }): string {
  const name = delta.previous.monthName.toLowerCase()
  if (delta.diff === 0) return `Igual que en ${name}`
  return `${formatBs(Math.abs(delta.diff))} ${delta.diff > 0 ? 'más' : 'menos'} que en ${name}`
}

// ─── Payment formula ─────────────────────────────────────────────────────────

export interface FormulaLine {
  kind: 'regular' | 'practice'
  hours: number
  rate: number
  gross: number
}

export interface PaymentFormula {
  lines: FormulaLine[]
  hours: number
  gross: number
  retention: number
  retentionPercent: number
  /** What closes gross − retention + adjustment = net, whatever the stored adjustment says. */
  adjustment: number
  net: number
  showRetention: boolean
  showAdjustment: boolean
}

/** hours × rate = gross − RC-IVA ± adjustment = net, from the values the server returned. */
export function paymentFormula(month: PublishedMonth): PaymentFormula | null {
  if (!month.available || month.net === null || month.gross === null || month.hours === null) return null
  const entries = [month.regular, month.practice].filter((entry): entry is BillingHistoryInfo => entry !== null && hasAmounts(entry))
  const lines: FormulaLine[] = entries.map((entry) => ({
    kind: entry.planilla_type === 'practice' ? 'practice' : 'regular',
    hours: entry.total_hours ?? 0,
    rate: entry.rate_per_hour ?? 0,
    gross: entry.gross_payment ?? 0,
  }))
  const retention = month.retention ?? 0
  const adjustment = round2(month.net - (month.gross - retention))
  const rate = entries.find((entry) => (entry.retention_rate ?? 0) > 0)?.retention_rate ?? 0
  return {
    lines,
    hours: month.hours,
    gross: month.gross,
    retention,
    retentionPercent: Math.round(rate * 100),
    adjustment,
    net: month.net,
    showRetention: retention > 0,
    showAdjustment: month.hasAdjustment || adjustment !== 0,
  }
}

export interface NextAction {
  kind: 'invoice' | 'retention_letter'
  headline: string
  amount: number
  note: string
  /** Where the next step happens in SIPAD; null when it happens outside (the invoice). */
  to: string | null
  cta: string | null
  /** One sentence for «Siguiente paso». */
  step: string
}

export function nextAction(month: PublishedMonth): NextAction | null {
  if (!month.available || month.net === null || month.gross === null) return null
  const instruction = invoiceInstruction({
    gross_payment: month.gross,
    retention_amount: month.retention,
    net_payment: month.net,
    has_retention: month.hasRetention,
  })
  if (!instruction) return null
  const name = monthWord(month.month)
  if (instruction.kind === 'retention_letter') {
    return {
      ...instruction,
      to: RETENTION_LETTER_PATH,
      cta: 'Generar carta de retención',
      step: `Genera la carta de ${name} y fírmala en rectorado.`,
    }
  }
  return { ...instruction, to: null, cta: null, step: `Emite tu factura de ${name} por este monto.` }
}

// ─── Month in progress ───────────────────────────────────────────────────────

export type MonthInProgress =
  | { state: 'published'; month: number; year: number; label: string }
  | { state: 'open'; month: number; year: number; label: string }
  | { state: 'closed'; month: number; year: number; label: string }

/**
 * Where the payroll of the calendar month stands. The corte runs 21 → 20, so it is open until the 20th of
 * the month and then waits for administration to publish it.
 */
export function monthInProgress(today: string, published: PublishedMonth[], currentPublished: boolean): MonthInProgress {
  const match = DATE_ONLY.exec(today)
  const year = Number(match?.[1])
  const month = Number(match?.[2])
  const day = Number(match?.[3])
  const name = monthTitle(month)
  const abbreviation = MONTH_ABBREVIATIONS[month - 1]

  if (currentPublished || published.some((entry) => entry.year === year && entry.month === month)) {
    return { state: 'published', month, year, label: `${name}: publicada` }
  }
  if (day <= CORTE_END_DAY) {
    return { state: 'open', month, year, label: `${name}: corte abierto hasta el ${CORTE_END_DAY}/${abbreviation}` }
  }
  return {
    state: 'closed',
    month,
    year,
    label: `${name}: corte cerrado el ${CORTE_END_DAY}/${abbreviation}, falta que se publique`,
  }
}

// ─── Months chart ────────────────────────────────────────────────────────────

export interface ChartBar {
  key: string
  label: string
  value: number
  isCurrent: boolean
}

/** The last published months, oldest first, with their net amount. */
export function chartBars(months: PublishedMonth[], selectedKey: string, limit = 6): ChartBar[] {
  return months
    .filter((month) => month.net !== null)
    .slice(0, limit)
    .reverse()
    .map((month) => ({
      key: month.key,
      label: MONTH_ABBREVIATIONS[month.month - 1] ?? String(month.month),
      value: month.net ?? 0,
      isCurrent: month.key === selectedKey,
    }))
}

// ─── Next class ──────────────────────────────────────────────────────────────

interface ScheduleSlot {
  dia: string
  hora_inicio: string
  hora_fin: string
}

interface ScheduleLike {
  designations: Array<{ subject: string; group_code: string; schedule: ScheduleSlot[] }>
}

export interface NextClass {
  subject: string
  group: string
  day: string
  start: string
  end: string
  isToday: boolean
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.split(':')
  return Number(hours) * 60 + Number(minutes)
}

const boliviaClock = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: BOLIVIA_TIME_ZONE,
})
const ENGLISH_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The class still to come today or, failing that, the first one of the next day with classes. */
export function nextClass(schedule: ScheduleLike, now: Date): NextClass | null {
  const parts = boliviaClock.formatToParts(now)
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? ''
  const today = ENGLISH_WEEKDAYS.indexOf(part('weekday'))
  const minutesNow = Number(part('hour')) * 60 + Number(part('minute'))

  const slots = schedule.designations.flatMap((designation) =>
    designation.schedule.map((slot) => ({
      subject: designation.subject,
      group: designation.group_code,
      day: slot.dia,
      dayIndex: WEEKDAYS.indexOf(slot.dia),
      start: slot.hora_inicio.slice(0, 5),
      end: slot.hora_fin.slice(0, 5),
    })),
  ).filter((slot) => slot.dayIndex >= 0)

  const ranked = slots
    .map((slot) => {
      const daysAhead = (slot.dayIndex - today + 7) % 7
      // A class that already ended today is next week's.
      const ahead = daysAhead === 0 && minutesOf(slot.end) <= minutesNow ? 7 : daysAhead
      return { slot, ahead }
    })
    .sort((a, b) => a.ahead - b.ahead || minutesOf(a.slot.start) - minutesOf(b.slot.start))

  const next = ranked[0]
  if (!next) return null
  const { slot, ahead } = next
  return { subject: slot.subject, group: slot.group, day: slot.day, start: slot.start, end: slot.end, isToday: ahead === 0 }
}

// ─── Pending items ───────────────────────────────────────────────────────────

export interface PendingItem {
  id: 'retention-letter' | 'requests' | 'messages' | 'notifications'
  tone: PortalTone
  title: string
  meta: string
  to: string
  cta: string
}

/** Requests the administration answered in the last two weeks; SIPAD keeps no "read" flag for them. */
export function countRecentlyAnswered(
  requests: Array<{ status: string; responded_at?: string | null }>,
  now: Date,
  days = 14,
): number {
  const since = now.getTime() - days * 24 * 60 * 60 * 1000
  return requests.filter((request) => {
    if (request.status === 'pending' || !request.responded_at) return false
    const answeredAt = new Date(request.responded_at).getTime()
    return !Number.isNaN(answeredAt) && answeredAt >= since
  }).length
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

export function buildPendingItems(input: {
  latest: PublishedMonth | null
  answeredRequests: number
  unreadMessages: number
  unreadNotifications: number
}): PendingItem[] {
  const items: PendingItem[] = []
  const action = input.latest ? nextAction(input.latest) : null
  if (input.latest && action?.kind === 'retention_letter') {
    items.push({
      id: 'retention-letter',
      tone: 'warning',
      title: `Firmar la carta de retención de ${monthWord(input.latest.month)} en rectorado`,
      meta: `Mis pagos${formatPublishedDate(input.latest.publishedAt) ? ` · publicada el ${formatPublishedDate(input.latest.publishedAt)}` : ''}`,
      to: RETENTION_LETTER_PATH,
      cta: 'Generar carta',
    })
  }
  if (input.answeredRequests > 0) {
    items.push({
      id: 'requests',
      tone: 'info',
      title: plural(
        input.answeredRequests,
        'Leer la respuesta a tu solicitud',
        `Leer las respuestas a tus ${input.answeredRequests} solicitudes`,
      ),
      meta: 'Comunicación',
      to: '/portal/requests',
      cta: 'Ver',
    })
  }
  if (input.unreadMessages > 0) {
    items.push({
      id: 'messages',
      tone: 'info',
      title: plural(input.unreadMessages, 'Responder el mensaje sin leer', `Leer los ${input.unreadMessages} mensajes sin leer`),
      meta: 'Comunicación',
      to: '/portal/chat',
      cta: 'Abrir chat',
    })
  }
  if (input.unreadNotifications > 0) {
    items.push({
      id: 'notifications',
      tone: 'info',
      title: plural(input.unreadNotifications, 'Leer 1 aviso nuevo', `Leer ${input.unreadNotifications} avisos nuevos`),
      meta: 'Comunicación',
      to: '/portal/notifications',
      cta: 'Ver',
    })
  }
  return items
}

// ─── My attendance ───────────────────────────────────────────────────────────

/** Shape of GET /api/portal/attendance. The mapping to the view below lives in `normalizeAttendance` only. */
export interface RawTheoryRecord {
  date: string
  scheduled_start: string
  scheduled_end: string
  subject: string
  group: string
  semester: string
  activity_type: string
  entry: string | null
  exit: string | null
  status: string
  late_minutes: number
  academic_hours: number
}

export interface RawPracticeRecord {
  date: string
  start: string
  end: string
  actual_start: string | null
  actual_end: string | null
  subject: string
  group: string
  semester: string
  status: string
  hours: number
}

export interface RawTheorySummary {
  scheduled: number
  attended: number
  late: number
  late_minutes: number
  no_exit: number
  absent: number
  paid_hours: number
}

export interface RawPracticeSummary {
  scheduled: number
  attended: number
  late: number
  justified: number
  absent: number
  /** Rows nobody marked (or whose month was paid without attendance discount): not faults. */
  unregistered: number
  /** Hours of the published practice payroll, or the registered ones while the month is open. */
  paid_hours: number
}

interface RawSection<Summary, Record> {
  /** False: the teacher has no records of this type for the month, so the section is not shown. */
  processed: boolean
  /** Only true for a section the teacher has whose payroll is not published yet. */
  provisional: boolean
  summary: Summary
  records: Record[]
}

export interface RawAttendanceMonth {
  month: number
  year: number
  month_name: string
  provisional: boolean
  is_current: boolean
}

export interface RawAttendance {
  month: number
  year: number
  month_name: string
  corte_start: string
  corte_end: string
  provisional: boolean
  processed: boolean
  theory: RawSection<RawTheorySummary, RawTheoryRecord>
  practice: RawSection<RawPracticeSummary, RawPracticeRecord> & {
    /** The published practice payroll ignored attendance (discount_mode=full). */
    paid_without_attendance_discount: boolean
    /** The published practice payroll discounted attendance, so a class nobody marked was discounted in it. */
    unregistered_discounted?: boolean
  }
  /** Newest first. */
  months: RawAttendanceMonth[]
}

export interface TheoryRow {
  key: string
  date: string
  scheduled: string
  subject: string
  group: string
  entry: string | null
  exit: string | null
  status: string
  lateMinutes: number
  hours: number
}

export interface PracticeRow {
  key: string
  date: string
  scheduled: string
  subject: string
  group: string
  status: string
  hours: number
}

export interface AttendanceSection<Summary, Row> {
  processed: boolean
  provisional: boolean
  summary: Summary
  records: Row[]
}

export interface AttendanceMonthOption {
  value: string
  month: number
  year: number
  label: string
  provisional: boolean
  isCurrent: boolean
}

export interface AttendanceView {
  month: number
  year: number
  provisional: boolean
  corte: { start: string; end: string } | null
  theory: AttendanceSection<RawTheorySummary, TheoryRow>
  practice: AttendanceSection<RawPracticeSummary, PracticeRow> & { paidWithoutAttendanceDiscount: boolean; unregisteredDiscounted: boolean }
  months: AttendanceMonthOption[]
}

function shortTime(value: string | null | undefined): string | null {
  return value ? value.slice(0, 5) : null
}

function timeRange(start: string, end: string): string {
  return `${shortTime(start)} – ${shortTime(end)}`
}

export function attendanceMonthLabel(month: number, year: number, provisional: boolean): string {
  return `${monthTitle(month)} ${year}${provisional ? ' (provisional)' : ''}`
}

export function normalizeAttendance(raw: RawAttendance): AttendanceView {
  return {
    month: raw.month,
    year: raw.year,
    provisional: raw.provisional,
    corte: raw.corte_start && raw.corte_end ? { start: raw.corte_start, end: raw.corte_end } : null,
    theory: {
      processed: raw.theory.processed,
      provisional: raw.theory.provisional,
      summary: raw.theory.summary,
      records: raw.theory.records.map((record, index) => ({
        key: `${record.date}-${record.scheduled_start}-${record.group}-${index}`,
        date: record.date,
        scheduled: timeRange(record.scheduled_start, record.scheduled_end),
        subject: record.subject,
        group: record.group,
        entry: shortTime(record.entry),
        exit: shortTime(record.exit),
        status: record.status,
        lateMinutes: record.late_minutes,
        hours: record.academic_hours,
      })),
    },
    practice: {
      processed: raw.practice.processed,
      provisional: raw.practice.provisional,
      paidWithoutAttendanceDiscount: raw.practice.paid_without_attendance_discount === true,
      unregisteredDiscounted: raw.practice.unregistered_discounted === true,
      summary: raw.practice.summary,
      records: raw.practice.records.map((record, index) => ({
        key: `${record.date}-${record.start}-${record.group}-${index}`,
        date: record.date,
        scheduled: timeRange(record.start, record.end),
        subject: record.subject,
        group: record.group,
        status: record.status,
        hours: record.hours,
      })),
    },
    months: raw.months.map((entry) => ({
      value: `${entry.year}-${String(entry.month).padStart(2, '0')}`,
      month: entry.month,
      year: entry.year,
      label: attendanceMonthLabel(entry.month, entry.year, entry.provisional),
      provisional: entry.provisional,
      isCurrent: entry.is_current,
    })),
  }
}

export const NO_ATTENDANCE_MESSAGE = 'Todavía no hay asistencia registrada para este mes'
export const PAID_IN_FULL_NOTICE = 'Este mes se pagó completo, sin descontar asistencia'

export const UNREGISTERED_EXPLANATION = '«Sin registrar» significa que administración todavía no marcó esa clase; no cuenta como falta.'
export const UNREGISTERED_DISCOUNTED_EXPLANATION =
  '«Sin registrar» significa que administración no marcó esa clase. Se descontó de tu pago de este mes.'

export type AttendanceSectionState = 'hidden' | 'records'

/** A section only exists for a teacher who has records of that type this month; otherwise it is not shown at all. */
export function attendanceSectionState(section: { processed: boolean; records: unknown[] }): AttendanceSectionState {
  return section.processed && section.records.length > 0 ? 'records' : 'hidden'
}

export function attendanceSections(view: Pick<AttendanceView, 'theory' | 'practice'>): Array<'theory' | 'practice'> {
  return (['theory', 'practice'] as const).filter((kind) => attendanceSectionState(view[kind]) === 'records')
}

/** The banner follows the month flag, and only makes sense when there is a section to qualify. */
export function showProvisionalNotice(view: Pick<AttendanceView, 'provisional' | 'theory' | 'practice'>): boolean {
  return view.provisional && attendanceSections(view).length > 0
}

/** `discounted`: the month was paid with attendance discount, so a class nobody marked was discounted in that payment. */
export function attendanceStatusLabel(status: string, lateMinutes: number, discounted = false): { label: string; tone: PortalTone } {
  switch (status) {
    case 'ATTENDED':
      return { label: 'Asistió', tone: 'success' }
    case 'LATE':
      return { label: lateMinutes > 0 ? `Atraso de ${lateMinutes} min` : 'Con atraso', tone: 'warning' }
    case 'NO_EXIT':
      return { label: 'Sin marcar salida', tone: 'warning' }
    case 'JUSTIFIED':
      return { label: 'Justificada', tone: 'info' }
    case 'ABSENT':
      return { label: 'Falta', tone: 'destructive' }
    case 'UNREGISTERED':
      return discounted ? { label: 'Sin registrar · descontada', tone: 'warning' } : { label: 'Sin registrar', tone: 'neutral' }
    default:
      return { label: status, tone: 'neutral' }
  }
}

export interface SummaryItem {
  label: string
  value: string
}

export function theorySummaryItems(summary: RawTheorySummary): SummaryItem[] {
  return [
    { label: 'Programadas', value: String(summary.scheduled) },
    { label: 'Asistidas', value: String(summary.attended) },
    { label: 'Con atraso', value: summary.late > 0 ? `${summary.late} (${summary.late_minutes} min)` : String(summary.late) },
    { label: 'Sin salida', value: String(summary.no_exit) },
    { label: 'Faltas', value: String(summary.absent) },
    { label: 'Horas pagadas', value: formatHours(summary.paid_hours) },
  ]
}

/** `provisional`: the hours are what is registered so far, not what the published payroll pays. */
export function practiceSummaryItems(summary: RawPracticeSummary, provisional: boolean, discounted = false): SummaryItem[] {
  const items: SummaryItem[] = [
    { label: 'Programadas', value: String(summary.scheduled) },
    { label: 'Asistidas', value: String(summary.attended) },
    { label: 'Con atraso', value: String(summary.late) },
    { label: 'Justificadas', value: String(summary.justified) },
  ]
  if (summary.absent > 0 || summary.unregistered === 0) items.push({ label: 'Faltas', value: String(summary.absent) })
  if (summary.unregistered > 0) {
    items.push({ label: discounted ? 'Sin registrar (descontadas)' : 'Sin registrar', value: String(summary.unregistered) })
  }
  items.push({ label: provisional ? 'Horas según lo registrado' : 'Horas pagadas', value: formatHours(summary.paid_hours) })
  return items
}

// ─── Monthly payroll page ────────────────────────────────────────────────────

/** The step still pending after publication; only the latest published month has one, older months are history. */
export function timelineNextStep(month: PublishedMonth, isLatest: boolean): string | null {
  const action = isLatest ? nextAction(month) : null
  if (!action) return null
  return action.kind === 'retention_letter'
    ? 'Falta firmar la carta de retención en rectorado'
    : 'Emite tu factura por el monto a facturar'
}

