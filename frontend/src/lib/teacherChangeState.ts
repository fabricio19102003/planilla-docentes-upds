import type {
  DesignationChangeBlocker,
  DesignationChangeHistoryItem,
  DesignationChangeIncomingLoad,
  DesignationChangeItem,
  DesignationChangeRegeneration,
  DesignationChangeTeacherImpact,
  DesignationChangeWarning,
  TeacherChangeReason,
  TeacherDesignationSummary,
} from '@/api/types'

export interface TeacherChangeForm {
  period: string
  effectiveFrom: string
  incomingCi: string
  outgoingCi: string
  /** null means every designation of the outgoing teacher still active on the date. */
  designationId: number | null
  /** One of REASON_OPTIONS, or '' while nothing is chosen. */
  reason: string
  note: string
}

export const NOTE_MAX = 500

export const REASON_OPTIONS: Array<{ value: TeacherChangeReason; label: string }> = [
  { value: 'renuncia', label: 'Renuncia' },
  { value: 'licencia', label: 'Licencia' },
  { value: 'reasignacion', label: 'Reasignación' },
  { value: 'otro', label: 'Otro' },
]

export const UNDO_RULE = 'Se puede deshacer mientras la planilla del mes no esté aprobada ni su facturación publicada y el entrante no tenga asistencia desde la fecha.'

export function reasonLabel(reason: string) {
  return REASON_OPTIONS.find((option) => option.value === reason)?.label ?? reason
}

/** Why the reason and note cannot be sent, or null: a reason is required and the note only with "otro". */
export function reasonError(reason: string, note: string) {
  if (!REASON_OPTIONS.some((option) => option.value === reason)) return 'Elige un motivo para poder aplicar el cambio.'
  const text = note.trim()
  if (reason === 'otro' && !text) return 'La nota es obligatoria con «Otro».'
  if (text.length > NOTE_MAX) return `La nota admite hasta ${NOTE_MAX} caracteres.`
  return null
}

export function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`
}

/** Designations that are still running on the change date (the ones a change can move). */
export function activeDesignations(items: TeacherDesignationSummary[], effectiveFrom: string) {
  return items.filter((item) => !item.contract_end_date || item.contract_end_date >= effectiveFrom)
}

export function changeRequestBody(form: TeacherChangeForm) {
  if (!form.period || !form.effectiveFrom || !form.incomingCi || !form.outgoingCi) return null
  if (reasonError(form.reason, form.note)) return null
  const base = {
    academic_period: form.period,
    effective_from: form.effectiveFrom,
    incoming_teacher_ci: form.incomingCi,
    reason: form.reason as TeacherChangeReason,
    note: form.note.trim() || null,
  }
  return form.designationId === null
    ? { ...base, scope: 'teacher' as const, outgoing_teacher_ci: form.outgoingCi }
    : { ...base, scope: 'designation' as const, designation_id: form.designationId }
}

/** Last day paid to the outgoing teacher (the day before the change), as YYYY-MM-DD. */
export function outgoingUntil(effectiveFrom: string) {
  const [year, month, day] = effectiveFrom.split('-').map(Number)
  const previous = new Date(Date.UTC(year, month - 1, day - 1))
  return previous.toISOString().slice(0, 10)
}

export function impactRows(teachers: DesignationChangeTeacherImpact[]) {
  return teachers.map((item) => ({
    ...item,
    hours_delta: item.hours_after - item.hours_before,
    amount_delta: Math.round((item.amount_after - item.amount_before) * 100) / 100,
  }))
}

export function impactTotals(teachers: DesignationChangeTeacherImpact[]) {
  const before = Math.round(teachers.reduce((sum, item) => sum + item.amount_before, 0) * 100) / 100
  const after = Math.round(teachers.reduce((sum, item) => sum + item.amount_after, 0) * 100) / 100
  return { before, after, delta: Math.round((after - before) * 100) / 100 }
}

/** Bolivian format without depending on the runtime's Intl data: Bs 1.234,50. */
export function formatBs(value: number) {
  const sign = value < 0 ? '-' : ''
  const [whole, cents] = Math.abs(value).toFixed(2).split('.')
  return `${sign}Bs ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`
}

/** Server reason for a failed request: a plain detail, or a message followed by every blocker (inside `detail` or at the top level). */
export function apiErrorText(error: unknown, fallback: string) {
  const data = (error as { response?: { data?: { detail?: unknown } & Record<string, unknown> } })?.response?.data
  const detail = data?.detail
  if (typeof detail === 'string') return detail
  const source = detail && typeof detail === 'object' ? detail : data
  if (source && typeof source === 'object' && 'message' in source) {
    const { message, blockers } = source as { message: unknown; blockers?: { message?: unknown }[] }
    const reasons = Array.isArray(blockers) ? blockers.map((item) => String(item?.message ?? '')).filter(Boolean) : []
    return [String(message), ...reasons].join(' ')
  }
  return fallback
}

const PERIOD_FORMAT = /^(I{1,2})\/(\d{4})$/

/** Sort key of a "II/2026" period: year then semester, or null when the format is unknown. */
function periodRank(period: string) {
  const match = PERIOD_FORMAT.exec(period)
  return match ? Number(match[2]) * 10 + match[1].length : null
}

/** Periods to pick from: the active one first, then the other draft periods newest first. */
export function periodOptions(activePeriod: string | undefined, draftPeriods: string[]) {
  const others = [...new Set(draftPeriods.filter(Boolean))].filter((period) => period !== activePeriod)
  others.sort((a, b) => {
    const rankA = periodRank(a)
    const rankB = periodRank(b)
    if (rankA !== null && rankB !== null) return rankB - rankA
    if (rankA !== null) return -1
    if (rankB !== null) return 1
    return a.localeCompare(b)
  })
  return activePeriod ? [activePeriod, ...others] : others
}

/** Blockers under their designation (items order, then unknown ones), with the payroll-level ones last under "General". */
export function groupBlockers(blockers: DesignationChangeBlocker[], items: DesignationChangeItem[]) {
  const titles = new Map(items.map((item) => [item.designation_id, `${item.subject} · Sem. ${item.semester} · ${item.group_code}`]))
  const groups = new Map<number, string[]>(items.map((item) => [item.designation_id, []]))
  const general: string[] = []
  for (const blocker of blockers) {
    if (blocker.designation_id === null) general.push(blocker.message)
    else groups.set(blocker.designation_id, [...(groups.get(blocker.designation_id) ?? []), blocker.message])
  }
  const result: Array<{ key: string; title: string; messages: string[] }> = []
  for (const [id, messages] of groups) {
    if (messages.length) result.push({ key: String(id), title: titles.get(id) ?? `Designación #${id}`, messages })
  }
  if (general.length) result.push({ key: 'general', title: 'General', messages: general })
  return result
}

const WARNING_LOAD_CODE = 'incoming_overload'

const CHECK_KIND: Record<string, string> = {
  incoming_clash: 'Choque de horario',
  incoming_unavailable: 'Disponibilidad',
  incoming_overload: 'Carga semanal',
  future_publication: 'Publicación futura',
  unmatched_published_block: 'Bloque publicado sin designación',
  published_schedule_source: 'Horario publicado',
  before_assignment_start: 'Clase recién asignada',
  before_contract_start: 'Antes del contrato',
  after_contract_end: 'Después del contrato',
  incoming_has_designation: 'El entrante ya la tiene',
  outgoing_attendance_after_change: 'Asistencia del saliente',
  payroll_approved: 'Planilla aprobada',
  billing_published: 'Facturación publicada',
  same_teacher: 'Mismo docente',
}

const BLOCKER_HINT: Record<string, string> = {
  incoming_clash: 'Elige «Solo una» para dejar afuera la designación que choca, o libera ese horario del docente entrante en el Planificador.',
  incoming_has_designation: 'Elige «Solo una» para dejar afuera la designación que el entrante ya tiene.',
  payroll_approved: 'Elige una fecha de cambio posterior al último mes con planilla aprobada o facturación publicada.',
  billing_published: 'Elige una fecha de cambio posterior al último mes con planilla aprobada o facturación publicada.',
  future_publication: 'Hay un horario publicado que empieza después de esa fecha: revísalo en el Planificador o elige una fecha posterior a su inicio.',
  outgoing_attendance_after_change: 'Elige como fecha del cambio el día siguiente a la última clase que dio el docente saliente.',
  before_contract_start: 'Elige una fecha dentro del contrato de la designación, o déjala afuera con «Solo una».',
  after_contract_end: 'Elige una fecha dentro del contrato de la designación, o déjala afuera con «Solo una».',
  before_assignment_start: 'Elige una fecha posterior al inicio de esa clase en el horario publicado.',
  same_teacher: 'Elige un docente entrante distinto del saliente.',
}
const GENERIC_HINT = 'Revisa el motivo de cada bloqueo y corrige los datos del cambio.'

/** What the admin can do about the blockers of a preview, one sentence per kind of problem. */
export function blockerHints(blockers: Pick<DesignationChangeBlocker, 'code'>[]) {
  return [...new Set(blockers.map((item) => BLOCKER_HINT[item.code] ?? GENERIC_HINT))]
}

/** Short name of a check code, shown before its message. */
export function checkKind(code: string) {
  return CHECK_KIND[code] ?? 'Observación'
}

export type RowCheckState = 'excluded' | 'unchecked' | 'blocker' | 'warning' | 'clear'

export interface RowCheck {
  state: RowCheckState
  label: string
  kind: string | null
  message: string | null
  /** Other observations of the same row besides the one shown. */
  more: number
}

const ROW_LABEL: Record<RowCheckState, string> = {
  excluded: 'No incluida',
  unchecked: 'Sin verificar',
  blocker: 'Bloqueo',
  warning: 'Aviso',
  clear: 'Sin observaciones',
}

/**
 * Check state of one designation row from the preview: its blockers win over its warnings.
 * The weekly-load warning belongs to the incoming teacher, not to one row, so it is left out.
 */
export function rowCheck(
  designationId: number,
  included: boolean,
  preview: { blockers: DesignationChangeBlocker[]; warnings: DesignationChangeWarning[] } | null,
): RowCheck {
  const make = (state: RowCheckState, found: Array<{ code: string; message: string }> = []): RowCheck => ({
    state,
    label: ROW_LABEL[state],
    kind: found.length ? checkKind(found[0].code) : null,
    message: found.length ? found[0].message : null,
    more: Math.max(0, found.length - 1),
  })
  if (!included) return make('excluded')
  if (!preview) return make('unchecked')
  const blockers = preview.blockers.filter((item) => item.designation_id === designationId)
  if (blockers.length) return make('blocker', blockers)
  const warnings = preview.warnings.filter((item) => item.designation_id === designationId && item.code !== WARNING_LOAD_CODE)
  return warnings.length ? make('warning', warnings) : make('clear')
}

/** Warnings under their designation (items order, then unknown ones), then the weekly load, then "General". */
export function groupWarnings(warnings: DesignationChangeWarning[], items: DesignationChangeItem[]) {
  const titles = new Map(items.map((item) => [item.designation_id, `${item.subject} · Sem. ${item.semester} · ${item.group_code}`]))
  const groups = new Map<number, string[]>(items.map((item) => [item.designation_id, []]))
  const load: string[] = []
  const general: string[] = []
  for (const warning of warnings) {
    if (warning.code === WARNING_LOAD_CODE) load.push(warning.message)
    else if (warning.designation_id === null) general.push(warning.message)
    else groups.set(warning.designation_id, [...(groups.get(warning.designation_id) ?? []), warning.message])
  }
  const result: Array<{ key: string; title: string; messages: string[] }> = []
  for (const [id, messages] of groups) {
    if (messages.length) result.push({ key: String(id), title: titles.get(id) ?? `Designación #${id}`, messages })
  }
  if (load.length) result.push({ key: 'load', title: 'Carga semanal', messages: load })
  if (general.length) result.push({ key: 'general', title: 'General', messages: general })
  return result
}

export function checkCounts(preview: { blockers: unknown[]; warnings: unknown[] }) {
  return { blockers: preview.blockers.length, warnings: preview.warnings.length }
}

/** Weekly hours of the incoming teacher before and after the change against the reference threshold. */
export function incomingLoadSummary(load: DesignationChangeIncomingLoad) {
  const over = load.hours_after > load.threshold
  return {
    before: load.hours_before,
    after: load.hours_after,
    threshold: load.threshold,
    added: Math.round((load.hours_after - load.hours_before) * 100) / 100,
    over,
    overBy: over ? Math.round((load.hours_after - load.threshold) * 100) / 100 : 0,
  }
}

/** What stops the review from being applied: server blockers and a reason that cannot be sent. Warnings only count. */
export function reviewProblems(
  preview: { can_apply: boolean; blockers: unknown[]; warnings: unknown[] },
  reasonProblem: string | null,
) {
  const problems: string[] = []
  if (preview.blockers.length) problems.push(`${plural(preview.blockers.length, 'bloqueo', 'bloqueos')} sin resolver`)
  if (reasonProblem) problems.push(reasonProblem)
  return { canApply: preview.can_apply && problems.length === 0, problems, warnings: preview.warnings.length }
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** YYYY-MM-DD as DD/MM/YYYY, or "--" when empty. */
export function formatDmy(value: string | null | undefined) {
  if (!value) return '--'
  const [year, month, day] = value.slice(0, 10).split('-')
  return `${day}/${month}/${year}`
}

/** Month of a YYYY-MM-DD date as "diciembre 2026". */
export function monthLabel(value: string) {
  const [year, month] = value.split('-').map(Number)
  return `${MONTHS[month - 1]} ${year}`
}

export type HistoryFilter = 'all' | 'applied' | 'reverted'

export function historyStatusLabel(status: DesignationChangeHistoryItem['status']) {
  return status === 'applied' ? 'Aplicado' : 'Revertido'
}

export function historyCounts(items: Array<Pick<DesignationChangeHistoryItem, 'status'>>) {
  return {
    all: items.length,
    applied: items.filter((item) => item.status === 'applied').length,
    reverted: items.filter((item) => item.status === 'reverted').length,
  }
}

export function filterHistory<T extends Pick<DesignationChangeHistoryItem, 'status'>>(items: T[], filter: HistoryFilter) {
  return filter === 'all' ? items : items.filter((item) => item.status === filter)
}

export function historySummary(item: Pick<DesignationChangeHistoryItem, 'designation_count' | 'block_count'>) {
  return `${plural(item.designation_count, 'designación', 'designaciones')} · ${plural(item.block_count, 'bloque', 'bloques')}`
}

/** Condition to undo a change: the rule when it can be undone, otherwise the server reason. */
export function undoText(item: Pick<DesignationChangeHistoryItem, 'status' | 'can_undo' | 'undo_blocked_reason'>) {
  if (item.can_undo) return UNDO_RULE
  if (item.status === 'reverted') return item.undo_blocked_reason || 'Ya se revirtió.'
  // The server reason is already a full sentence ("No se puede deshacer: …").
  return item.undo_blocked_reason ?? 'No se puede deshacer.'
}

const WEEKDAY_LABEL: Record<string, string> = {
  monday: 'Lunes', lunes: 'Lunes',
  tuesday: 'Martes', martes: 'Martes',
  wednesday: 'Miércoles', miercoles: 'Miércoles', 'miércoles': 'Miércoles',
  thursday: 'Jueves', jueves: 'Jueves',
  friday: 'Viernes', viernes: 'Viernes',
  saturday: 'Sábado', sabado: 'Sábado', 'sábado': 'Sábado',
}

/** Spanish day name of a schedule weekday value; unknown values are shown as they come. */
export function weekdayLabel(value: string) {
  return WEEKDAY_LABEL[value.toLowerCase()] ?? value
}

/** "08:00:00", "10:00:00" as "08:00–10:00". */
export function timeRange(start: string, end: string) {
  return `${start.slice(0, 5)}–${end.slice(0, 5)}`
}

/** ["a", "b", "c"] as "a, b y c". */
export function joinList(items: string[]) {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`
}

/** One sentence with what the change means for each teacher, to confirm before applying. */
export function consequenceText(input: {
  outgoingName: string
  incomingName: string
  effectiveFrom: string
  items: Array<Pick<DesignationChangeItem, 'subject' | 'group_code'>>
}) {
  const subjects = joinList(input.items.map((item) => `${item.subject} · ${item.group_code}`))
  return `Desde el ${formatDmy(input.effectiveFrom)}, ${input.incomingName} dará ${subjects} y cobrará esas horas. ${input.outgoingName} cobra hasta el ${formatDmy(outgoingUntil(input.effectiveFrom))}.`
}

export const PLANILLA_LABEL = { regular: 'teoría', practice: 'práctica' } as const

/** The payrolls to rebuild as one sentence ("Regenera la planilla de teoría de diciembre 2026."), '' when there are none. */
export function regenerateSentence(items: Array<Pick<DesignationChangeRegeneration, 'planilla' | 'month' | 'year'>>) {
  if (!items.length) return ''
  const names = items.map((item) => `la planilla de ${PLANILLA_LABEL[item.planilla]} de ${monthLabel(`${item.year}-${String(item.month).padStart(2, '0')}-01`)}`)
  return `Regenera ${joinList(names)}.`
}

/** The undo rule in plain words, with the month and date of this change. */
export function undoHelp(incomingName: string, effectiveFrom: string) {
  return `Puedes deshacerlo hasta que se apruebe la planilla de ${monthLabel(effectiveFrom)} o se publique su facturación, y mientras ${incomingName} no tenga asistencia registrada desde el ${formatDmy(effectiveFrom)}. Si ya no se puede, vas a ver el motivo.`
}

/** Why the server refused an undo: its reasons only, since the dialog title already says it failed. */
export function undoRefusalText(error: unknown, fallback: string) {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  const blockers = (detail as { blockers?: { message?: unknown }[] } | undefined)?.blockers
  const reasons = Array.isArray(blockers) ? blockers.map((item) => String(item?.message ?? '')).filter(Boolean) : []
  return reasons.length ? reasons.join(' ') : apiErrorText(error, fallback)
}
