// Reversible «dar de baja» and guarded permanent deletion of teachers (UX wave 1, S1).

export type TeacherStatusFilter = 'active' | 'inactive' | 'all'

export const TEACHER_STATUS_OPTIONS: Array<{ value: TeacherStatusFilter; label: string }> = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'De baja' },
  { value: 'all', label: 'Todos' },
]

export interface TeacherRef {
  ci: string
  full_name: string
}

export interface BlockedDeletion extends TeacherRef {
  reasons: string[]
}

export interface TeacherActionSummary {
  title: string
  confirmLabel: string
  tone: 'default' | 'destructive'
  rows: Array<{ label: string; value: string }>
  /** Names of the teachers the action touches, listed in the dialog. */
  names: string[]
  warning: string | null
  consequence: string | null
}

const noun = (count: number) => (count === 1 ? 'docente' : 'docentes')

/** The first `limit` names and how many are left out. */
export function summarizeNames(teachers: TeacherRef[], limit: number): { shown: string[]; hidden: number } {
  const names = teachers.map((teacher) => teacher.full_name)
  return { shown: names.slice(0, limit), hidden: Math.max(0, names.length - limit) }
}

/** The permanent deletion is confirmed by typing the number of selected teachers. */
export function deletionConfirmed(typed: string, count: number): boolean {
  return count > 0 && typed.trim() === String(count)
}

export function buildBajaSummary(teachers: TeacherRef[], deactivate: boolean): TeacherActionSummary {
  const count = teachers.length
  const rows = [{ label: 'Docentes seleccionados', value: String(count) }]
  const names = teachers.map((teacher) => teacher.full_name)
  if (deactivate) {
    return {
      title: `Dar de baja a ${count} ${noun(count)}`,
      confirmLabel: 'Dar de baja',
      tone: 'default',
      rows,
      names,
      warning: null,
      consequence: 'Dejan de aparecer en el listado de activos y no se les podrán crear designaciones ni contratos nuevos. '
        + 'Sus designaciones, contratos, asistencia y pagos no cambian. Puedes reactivarlos cuando quieras.',
    }
  }
  return {
    title: `Reactivar a ${count} ${noun(count)}`,
    confirmLabel: 'Reactivar',
    tone: 'default',
    rows,
    names,
    warning: null,
    consequence: 'Vuelven al listado de activos y se les pueden crear designaciones y contratos nuevos.',
  }
}

export function buildDeleteSummary(teachers: TeacherRef[]): TeacherActionSummary {
  const count = teachers.length
  return {
    title: `Eliminar definitivamente ${count} ${noun(count)}`,
    confirmLabel: 'Eliminar definitivamente',
    tone: 'destructive',
    rows: [{ label: 'Docentes seleccionados', value: String(count) }],
    names: teachers.map((teacher) => teacher.full_name),
    warning: 'Solo se eliminan los docentes sin designaciones, contratos, asistencia ni pagos; también se borra su cuenta de usuario. '
      + 'A los demás no se les hace nada: usa dar de baja para conservar su historial.',
    consequence: 'No se puede deshacer.',
  }
}

export function describeBlockedDeletions(blocked: BlockedDeletion[]): string[] {
  return blocked.map((teacher) => `${teacher.full_name}: ${teacher.reasons.join(', ')}`)
}
