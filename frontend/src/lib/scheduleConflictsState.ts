import type { ClashKind, ConflictBlockSummary, FreeSlot, ScheduleClash } from '@/api/types'

const CLASH_LABELS: Record<ClashKind, string> = {
  teacher: 'Docente',
  group: 'Grupo',
  classroom: 'Aula',
  split_group: 'Grupo dividido',
}

const WEEKDAY_LABELS: Record<string, string> = {
  lunes: 'Lunes', martes: 'Martes', miercoles: 'Miércoles', jueves: 'Jueves',
  viernes: 'Viernes', sabado: 'Sábado', domingo: 'Domingo',
}

export const clashLabel = (kind: ClashKind) => CLASH_LABELS[kind]
export const weekdayLabel = (weekday: string) => WEEKDAY_LABELS[weekday] ?? weekday

const groupName = (semester: number | null, group: string | null) =>
  semester === null ? `${group ?? ''}` : `${semester}.º ${group ?? ''}`

/** One sentence that says who or what is double booked. */
export function clashDescription(clash: ScheduleClash) {
  const [left, right] = clash.blocks
  if (clash.kind === 'teacher') {
    const name = left.teacher_name || left.teacher_ci || 'El docente'
    return `${name} tiene dos clases a la vez: ${left.subject_name} (${groupName(left.semester, left.group_code)}) y ${right.subject_name} (${groupName(right.semester, right.group_code)}).`
  }
  if (clash.kind === 'classroom') {
    return `${clash.classroom_code} está ocupada por dos clases: ${groupName(left.semester, left.group_code)} y ${groupName(right.semester, right.group_code)}.`
  }
  if (clash.kind === 'split_group') {
    return `${groupName(clash.semester, clash.group_code)} tiene teoría y práctica de ${left.subject_name} a la vez (grupo dividido).`
  }
  return `${groupName(clash.semester, clash.group_code)} tiene dos clases a la vez: ${left.subject_name} y ${right.subject_name}.`
}

/** One real problem behind one or many reported pairs: a room, teacher or group double booked in a stretch of the day. */
export interface ClashCause {
  key: string
  kind: ClashKind
  severity: 'conflict' | 'warning'
  weekday: string
  start_time: string
  end_time: string
  /** How many reported pairs of blocks this cause covers. */
  pairs: number
  blocks: ConflictBlockSummary[]
  classroom_code: string | null
  teacher_ci: string | null
  group_code: string | null
  semester: number | null
}

const resourceKey = (clash: ScheduleClash) => (clash.kind === 'classroom'
  ? clash.classroom_code ?? ''
  : clash.kind === 'teacher' ? clash.teacher_ci ?? '' : `${clash.semester}|${clash.group_code}`)

/** Pairs of the same kind, resource and day whose overlaps chain together are one cause («4 grupos en la misma aula», not 6 filas). */
export function groupClashes(clashes: ScheduleClash[]): ClashCause[] {
  const byResource = new Map<string, ScheduleClash[]>()
  for (const clash of clashes) {
    const key = `${clash.kind}|${resourceKey(clash)}|${clash.weekday}`
    byResource.set(key, [...(byResource.get(key) ?? []), clash])
  }
  const causes: ClashCause[] = []
  for (const [key, members] of byResource) {
    let open: ClashCause | null = null
    for (const clash of [...members].sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time))) {
      if (open && clash.start_time < open.end_time) {
        open.end_time = clash.end_time > open.end_time ? clash.end_time : open.end_time
        open.pairs += 1
        if (clash.severity === 'conflict') open.severity = 'conflict'
        for (const block of clash.blocks) if (!open.blocks.some((known) => known.key === block.key)) open.blocks.push(block)
        continue
      }
      open = {
        key: `${key}|${clash.start_time}`, kind: clash.kind, severity: clash.severity, weekday: clash.weekday,
        start_time: clash.start_time, end_time: clash.end_time, pairs: 1, blocks: [...clash.blocks],
        classroom_code: clash.classroom_code, teacher_ci: clash.teacher_ci, group_code: clash.group_code, semester: clash.semester,
      }
      causes.push(open)
    }
  }
  return causes
}

export const countCauses = (clashes: ScheduleClash[]) => groupClashes(clashes).length

/** «COB-NUEVO-P3-A22 · Lunes 08:00–09:30». */
export function causeTitle(cause: ClashCause): string {
  const who = cause.kind === 'classroom'
    ? cause.classroom_code
    : cause.kind === 'teacher'
      ? cause.blocks.find((block) => block.teacher_ci === cause.teacher_ci)?.teacher_name || cause.teacher_ci
      : groupName(cause.semester, cause.group_code)
  return `${who} · ${weekdayLabel(cause.weekday)} ${cause.start_time}–${cause.end_time}`
}

/** What is stacked on that room, teacher or group in that stretch. */
export function causeDescription(cause: ClashCause): string {
  const groups = [...new Set(cause.blocks.map((block) => groupName(block.semester, block.group_code)))]
  if (cause.kind === 'classroom') return `${groups.length} ${groups.length === 1 ? 'grupo' : 'grupos'} a la vez: ${groups.join(', ')}.`
  if (cause.kind === 'split_group') return `Tiene teoría y práctica de ${cause.blocks[0]?.subject_name ?? 'la materia'} a la vez (grupo dividido).`
  if (cause.kind === 'teacher') {
    return `${cause.blocks.length} clases a la vez: ${cause.blocks.map((block) => `${block.subject_name} (${groupName(block.semester, block.group_code)})`).join(', ')}.`
  }
  return `${cause.blocks.length} clases a la vez: ${cause.blocks.map((block) => block.subject_name).join(', ')}.`
}

export interface ConflictsFilters {
  period: string
  source: 'current' | 'draft'
  draftId: number | null
  date: string
  threshold: number
}

/** Query string for /schedule-conflicts, or null while the filters are incomplete. */
export function conflictsParams(filters: ConflictsFilters) {
  if (!filters.period || !filters.date || !(filters.threshold > 0)) return null
  if (filters.source === 'draft') {
    if (!filters.draftId) return null
    return { academic_period: filters.period, source: 'draft' as const, draft_id: filters.draftId, date: filters.date, load_threshold: filters.threshold }
  }
  return { academic_period: filters.period, source: 'current' as const, date: filters.date, load_threshold: filters.threshold }
}

/** Free slots of one group (`group:<semester>|<code>`) or classroom (`room:<code>`). */
export function filterFreeSlots(free: { groups: FreeSlot[]; rooms: FreeSlot[] }, selection: string): FreeSlot[] {
  if (selection.startsWith('group:')) {
    const [semester, code] = selection.slice('group:'.length).split('|')
    return free.groups.filter((item) => String(item.semester) === semester && item.group_code === code)
  }
  if (selection.startsWith('room:')) {
    const code = selection.slice('room:'.length)
    return free.rooms.filter((item) => item.classroom_code === code)
  }
  return []
}

export interface DesignationLoadForm {
  period: string
  effectiveFrom: string
  file: File
}

export function loadFormData(form: DesignationLoadForm, digest?: string) {
  const data = new FormData()
  data.append('academic_period', form.period)
  data.append('effective_from', form.effectiveFrom)
  data.append('workbook', form.file)
  if (digest) data.append('digest', digest)
  return data
}
