export type AcademicCollectionResource = 'programs' | 'subjects' | 'offerings' | 'groups' | 'classrooms'

export const ACADEMIC_MANAGEMENT_ROOT = '/admin/academic-management'
export const TEACHER_SEARCH_PAGE_SIZE = 20

export function academicCollectionRequest(resource: AcademicCollectionResource) {
  return {
    queryKey: ['academic-management', resource] as const,
    url: `${ACADEMIC_MANAGEMENT_ROOT}/${resource}`,
  }
}

/** What a catalog record is still used by; mirrors the server's `CatalogUsageResponse`. */
export interface CatalogUsage {
  published_blocks: number
  draft_blocks: number
  active_offerings: number
  active_groups: number
}

export function catalogUsageRequest(resource: AcademicCollectionResource, id: number | null) {
  return {
    queryKey: ['academic-management', resource, id, 'usage'] as const,
    url: `${ACADEMIC_MANAGEMENT_ROOT}/${resource}/${id}/usage`,
    enabled: id !== null,
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** «4 bloques publicados y 2 bloques en borradores»: only what is above zero. */
export function catalogUsageText(usage: CatalogUsage): string {
  const parts = [
    usage.published_blocks > 0 && plural(usage.published_blocks, 'bloque publicado', 'bloques publicados'),
    usage.draft_blocks > 0 && plural(usage.draft_blocks, 'bloque en borradores', 'bloques en borradores'),
    usage.active_offerings > 0 && plural(usage.active_offerings, 'oferta activa', 'ofertas activas'),
    usage.active_groups > 0 && plural(usage.active_groups, 'grupo activo', 'grupos activos'),
  ].filter((part): part is string => Boolean(part))
  if (!parts.length) return 'sin uso en horarios ni dependientes activos'
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`
}

const RESOURCE_NOUN: Record<AcademicCollectionResource | 'availability', { noun: string; row: string }> = {
  programs: { noun: 'programa', row: 'Programa' },
  subjects: { noun: 'asignatura', row: 'Asignatura' },
  offerings: { noun: 'oferta', row: 'Oferta' },
  groups: { noun: 'grupo', row: 'Grupo' },
  classrooms: { noun: 'aula', row: 'Aula' },
  availability: { noun: 'bloque de disponibilidad', row: 'Bloque' },
}

/** Shape of `ConfirmAlertSummary`, kept local so this module stays free of component imports. */
export interface DeactivationSummary {
  title: string
  confirmLabel: string
  tone: 'destructive'
  rows: Array<{ label: string; value: string }>
  warning: string | null
  consequence: string
}

/** Confirmation of «Desactivar»: names the record and what still uses it. Availability blocks have no usage. */
export function deactivationSummary({ resource, label, usage, usageState }: {
  resource: AcademicCollectionResource | 'availability'
  label: string
  usage?: CatalogUsage
  usageState?: 'loading' | 'error'
}): DeactivationSummary {
  const { noun, row } = RESOURCE_NOUN[resource]
  const rows = [{ label: row, value: label }]
  let warning: string | null = null
  if (resource !== 'availability') {
    if (usage) {
      const text = catalogUsageText(usage)
      rows.push({ label: 'Uso', value: text })
      if (usage.published_blocks + usage.draft_blocks + usage.active_offerings + usage.active_groups > 0) warning = `${label} tiene ${text}.`
    } else if (usageState === 'error') {
      rows.push({ label: 'Uso', value: 'No se pudo consultar el uso' })
      warning = 'No se pudo consultar si el registro está en uso. Revisa antes de continuar.'
    } else {
      rows.push({ label: 'Uso', value: 'Consultando uso…' })
    }
  }
  return {
    title: `Desactivar ${noun}`,
    confirmLabel: 'Desactivar',
    tone: 'destructive',
    rows,
    warning,
    consequence: 'No se elimina: queda inactivo y puede volver con «Reactivar» desde esta misma lista.',
  }
}

export function teacherAvailabilityRequest(teacherCi: string, academicPeriod: string) {
  return {
    queryKey: ['academic-management', 'availability', teacherCi, academicPeriod] as const,
    url: `${ACADEMIC_MANAGEMENT_ROOT}/availability`,
    params: { teacher_ci: teacherCi, academic_period: academicPeriod },
    enabled: Boolean(teacherCi && academicPeriod),
  }
}

export function teacherSearchRequest(search: string, page: number, status?: 'active' | 'inactive' | 'all') {
  return {
    queryKey: ['teachers', { search: search || undefined, page, perPage: TEACHER_SEARCH_PAGE_SIZE, ...(status ? { status } : {}) }] as const,
    params: {
      search: search || undefined,
      page,
      per_page: TEACHER_SEARCH_PAGE_SIZE,
      ...(status ? { status } : {}),
    },
  }
}

export function normalizeClassroomResources(value: string): string[] {
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

export function optionalPositiveInteger(value: string): number | null {
  return value === '' ? null : Number(value)
}

export function availabilityPayload(
  teacherCi: string,
  academicPeriod: string,
  form: { weekday: string; start_time: string; end_time: string },
) {
  return {
    teacher_ci: teacherCi,
    academic_period: academicPeriod,
    weekday: form.weekday,
    start_time: form.start_time,
    end_time: form.end_time,
  }
}

const foldText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Accent- and case-insensitive match on code or name; a blank query matches everything. */
export function matchesCatalogSearch(item: { code: string; name?: string }, query: string): boolean {
  const needle = foldText(query)
  if (!needle) return true
  return foldText(`${item.code} ${item.name ?? ''}`).includes(needle)
}

interface SubjectLike { id: number; code: string; name: string }
interface OfferingLike { subject_id: number; academic_period: string; semester: number; theory_hours: number; practice_hours: number; active: boolean }

export interface SubjectSemesterSection<S extends SubjectLike, O extends OfferingLike> {
  semester: number | null
  rows: Array<{ subject: S; offering: O | null }>
}

/** Subjects grouped by the semester of their offerings in the period; subjects without one go last. */
export function groupSubjectsBySemester<S extends SubjectLike, O extends OfferingLike>(
  subjects: S[], offerings: O[], period: string,
): SubjectSemesterSection<S, O>[] {
  const sections = new Map<number | null, SubjectSemesterSection<S, O>>()
  const add = (semester: number | null, subject: S, offering: O | null) => {
    const section = sections.get(semester) ?? { semester, rows: [] }
    section.rows.push({ subject, offering })
    sections.set(semester, section)
  }
  for (const subject of subjects) {
    const own = offerings.filter((item) => item.subject_id === subject.id && item.academic_period === period && item.active)
    if (!own.length) add(null, subject, null)
    for (const offering of own) add(offering.semester, subject, offering)
  }
  for (const section of sections.values()) section.rows.sort((a, b) => a.subject.code.localeCompare(b.subject.code))
  return [...sections.values()].sort((a, b) => (a.semester === null ? 1 : 0) - (b.semester === null ? 1 : 0)
    || (a.semester ?? 0) - (b.semester ?? 0))
}

const SHIFT_ORDER: Record<string, number> = { M: 0, T: 1, N: 2 }

/** Shift (M, T, N, then others) and number, accepting catalog codes like M-01. */
const groupKey = (code: string) => {
  const match = /^([A-Za-z]+)-?0*(\d+)$/.exec(code.trim())
  const shift = match ? SHIFT_ORDER[match[1].toUpperCase()] : undefined
  return shift === undefined ? [3, 0, code] as const : [shift, Number(match![2]), code] as const
}

/** Groups of the period by semester, in shift order M, T, N, then others (M-2 before M-10). */
export function groupGroupsBySemester<G extends { academic_period: string; semester: number; code: string }>(
  groups: G[], period: string,
): Array<{ semester: number; rows: G[] }> {
  const sections = new Map<number, G[]>()
  for (const group of groups.filter((item) => item.academic_period === period)) {
    sections.set(group.semester, [...(sections.get(group.semester) ?? []), group])
  }
  return [...sections.entries()].sort(([a], [b]) => a - b).map(([semester, rows]) => ({
    semester,
    rows: rows.sort((a, b) => {
      const [shiftA, numberA, codeA] = groupKey(a.code)
      const [shiftB, numberB, codeB] = groupKey(b.code)
      return shiftA - shiftB || numberA - numberB || codeA.localeCompare(codeB)
    }),
  }))
}

// ── Catalog tables ───────────────────────────────────────────────────────────

const PERIOD = /^(I{1,2})\/(\d{4})$/

/** Newest period first (II/2026 before I/2026 before II/2025); anything that is not a period goes last. */
export function comparePeriods(a: string, b: string): number {
  const rank = (period: string) => {
    const match = PERIOD.exec(period.trim())
    return match ? Number(match[2]) * 10 + match[1].length : -1
  }
  return rank(b) - rank(a) || a.localeCompare(b)
}

/** Offerings in one section per period, newest period first, each by semester and subject code. */
export function groupOfferingsByPeriod<O extends { academic_period: string; semester: number; subject: { code: string } }>(
  offerings: O[],
): Array<{ key: string; title: string; items: O[] }> {
  const periods = [...new Set(offerings.map((item) => item.academic_period))].sort(comparePeriods)
  return periods.map((period) => ({
    key: period,
    title: `Período ${period}`,
    items: offerings.filter((item) => item.academic_period === period)
      .sort((a, b) => a.semester - b.semester || a.subject.code.localeCompare(b.subject.code)),
  }))
}

const CLASSROOM_TYPES: Record<string, string> = { classroom: 'Aula', laboratory: 'Laboratorio', virtual: 'Virtual', other: 'Otro' }

export function classroomTypeLabel(type: string): string {
  return CLASSROOM_TYPES[type] ?? type
}

export type CategoryFilter = 'all' | 'troncal' | 'complementaria' | 'unclassified'

export const categoryFilterOptions: Array<{ value: CategoryFilter; label: string }> = [
  { value: 'all', label: 'Todas' },
  { value: 'troncal', label: 'Troncal' },
  { value: 'complementaria', label: 'Complementaria' },
  { value: 'unclassified', label: 'Sin clasificar' },
]

export function filterSubjectsByCategory<S extends { category: string | null }>(subjects: S[], filter: CategoryFilter): S[] {
  if (filter === 'all') return subjects
  return subjects.filter((subject) => (filter === 'unclassified' ? subject.category === null : subject.category === filter))
}

export function unclassifiedCount(subjects: Array<{ category: string | null }>): number {
  return subjects.filter((subject) => subject.category === null).length
}

// ── Availability for several days ────────────────────────────────────────────

const WEEK_ORDER = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

/** A new block may cover several days; editing one block moves it to a single day. */
export function toggleWeekday(days: string[], day: string, multiple: boolean): string[] {
  if (!multiple) return [day]
  return days.includes(day) ? days.filter((item) => item !== day) : [...days, day]
}

/** One availability payload per chosen day, in week order. */
export function availabilityPayloads(
  teacherCi: string,
  academicPeriod: string,
  days: string[],
  times: { start_time: string; end_time: string },
) {
  return [...days].sort((a, b) => WEEK_ORDER.indexOf(a) - WEEK_ORDER.indexOf(b))
    .map((weekday) => availabilityPayload(teacherCi, academicPeriod, { weekday, ...times }))
}

// ── Groups created from «Apertura de grupos» ─────────────────────────────────

const GROUP_CODE = /^([A-Za-z]+)-0*(\d+)$/

/** «M-03»: the next number after the highest one of the shift (its letter, or the first letter of its name). */
export function nextGroupCode(codes: string[], shift: string): string {
  const prefix = (shift.trim().match(/[A-Za-zÁÉÍÓÚÑ]/)?.[0] ?? 'G').toUpperCase()
  const numbers = codes.map((code) => GROUP_CODE.exec(code.trim())).filter((match) => match && match[1].toUpperCase() === prefix)
    .map((match) => Number(match![2]))
  return `${prefix}-${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(2, '0')}`
}

export interface GroupLaunch {
  /** Values of the «Agregar grupos» dialog. */
  form: Record<string, string>
  /** Groups still to create, this one included. */
  remaining: number
}

interface LaunchGroup { academic_period: string; semester: number; shift: string; code: string }

function launchForm(
  fixed: { programId: string; period: string; semester: string; shift: string; size: string },
  groups: LaunchGroup[],
): Record<string, string> {
  const codes = groups
    .filter((group) => group.academic_period === fixed.period && String(group.semester) === fixed.semester && group.shift === fixed.shift)
    .map((group) => group.code)
  return {
    program_id: fixed.programId, academic_period: fixed.period, semester: fixed.semester, shift: fixed.shift,
    code: nextGroupCode(codes, fixed.shift), expected_size: fixed.size,
  }
}

/** What the groups tab opens with when the link comes from «Apertura de grupos»; null for an ordinary visit. */
export function groupLaunch(
  params: { get: (name: string) => string | null },
  groups: LaunchGroup[],
  programs: Array<{ id: number; active: boolean }>,
): GroupLaunch | null {
  const period = params.get('period')
  const semester = params.get('semester')
  const shift = params.get('shift')
  const count = Number(params.get('count'))
  if (params.get('new') !== '1' || !period || !semester || !shift || !Number.isInteger(count) || count < 1) return null
  const active = programs.filter((program) => program.active)
  return {
    form: launchForm({ programId: active.length === 1 ? String(active[0].id) : '', period, semester, shift, size: params.get('size') ?? '' }, groups),
    remaining: count,
  }
}

/** The dialog for the next missing group once one was saved (`groups` already includes it); null when none is left. */
export function advanceGroupLaunch(launch: GroupLaunch, groups: LaunchGroup[]): GroupLaunch | null {
  if (launch.remaining <= 1) return null
  const { program_id, academic_period, semester, shift, expected_size } = launch.form
  return {
    form: launchForm({ programId: program_id, period: academic_period, semester, shift, size: expected_size }, groups),
    remaining: launch.remaining - 1,
  }
}
