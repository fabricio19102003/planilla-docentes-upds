// Order and totals of the teachers listed in the planilla detail (UX wave 2, FIN H3). Pure: the table only renders them.

export type TeacherSortKey = 'name' | 'hours' | 'amount'
export type SortDirection = 'asc' | 'desc'
export interface TeacherSort {
  key: TeacherSortKey
  direction: SortDirection
}

export interface SortableTeacher {
  teacher_name: string
  total_payable_hours: number
  total_payment: number
  has_retention?: boolean
  final_payment?: number
}

/** What the planilla pays the teacher: the payment after the retention when there is one. */
export function teacherNet(teacher: Pick<SortableTeacher, 'total_payment' | 'has_retention' | 'final_payment'>): number {
  return teacher.has_retention ? (teacher.final_payment ?? teacher.total_payment) : teacher.total_payment
}

/** The order the planilla always had: the highest amount first. */
export const DEFAULT_TEACHER_SORT: TeacherSort = { key: 'amount', direction: 'desc' }

/** Clicking the sorted column flips it; a new column starts with its natural direction (names A–Z, figures high to low). */
export function nextTeacherSort(sort: TeacherSort, key: TeacherSortKey): TeacherSort {
  if (sort.key === key) return { key, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
  return { key, direction: key === 'name' ? 'asc' : 'desc' }
}

const compareNames = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' })

export function sortTeachers<T extends SortableTeacher>(teachers: readonly T[], sort: TeacherSort): T[] {
  const sign = sort.direction === 'asc' ? 1 : -1
  // The amount sorts by the planilla's own total, as the list always did.
  const value = (teacher: T) => (sort.key === 'hours' ? teacher.total_payable_hours : teacher.total_payment)
  return [...teachers].sort((a, b) => {
    const primary = sort.key === 'name' ? compareNames(a.teacher_name, b.teacher_name) : value(a) - value(b)
    return sign * primary || compareNames(a.teacher_name, b.teacher_name)
  })
}

const cents = (value: number) => Math.round(value * 100) / 100

/** The total row: how many teachers the filter leaves, their payable hours and what they are paid. */
export function teacherRowsTotal(teachers: readonly SortableTeacher[]): { teachers: number; hours: number; net: number } {
  return {
    teachers: teachers.length,
    hours: teachers.reduce((sum, teacher) => sum + teacher.total_payable_hours, 0),
    net: cents(teachers.reduce((sum, teacher) => sum + teacherNet(teacher), 0)),
  }
}
