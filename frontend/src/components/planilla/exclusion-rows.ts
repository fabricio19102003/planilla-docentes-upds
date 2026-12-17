import type { DesignationOption, ExcludedDay } from '@/api/types'

export type ExclusionRow = ExcludedDay & {
  selectedSemesters?: string[]
  selectedSubjects?: string[]
  subjectSelections?: DesignationOption[]
}

export function getSubjectOptionKey(option: DesignationOption): string {
  return `${option.subject}||${option.group_code}||${option.semester}`
}

export function getUniqueSubjects(options: DesignationOption[]): string[] {
  return Array.from(new Set(options.map(option => option.subject))).sort((a, b) => a.localeCompare(b))
}

export function getGroupsForSubject(options: DesignationOption[], subject: string): DesignationOption[] {
  const seen = new Set<string>()
  return options.filter((option) => {
    if (option.subject !== subject) return false
    const key = getSubjectOptionKey(option)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function expandExcludedDays(rows: ExclusionRow[]): ExcludedDay[] {
  return rows.flatMap<ExcludedDay>((row) => {
    if (row.scope === 'subject') {
      const selections = row.subjectSelections ?? []
      return selections.map((selection) => ({
        date: row.date,
        scope: 'subject' as const,
        subject_id: selection.subject,
        group_id: selection.group_code,
        semester_id: selection.semester || undefined,
        reason: row.reason,
      }))
    }

    if (row.scope === 'semester') {
      const semesters = row.selectedSemesters ?? (row.semester_id ? [row.semester_id] : [])
      return semesters.map((semester) => ({
        date: row.date,
        scope: 'semester' as const,
        semester_id: semester,
        reason: row.reason,
      }))
    }

    return [{ date: row.date, scope: 'global', reason: row.reason }]
  })
}

export function hydrateExclusionRows(excludedDays: ExcludedDay[]): ExclusionRow[] {
  const rows = new Map<string, ExclusionRow>()

  for (const excluded of excludedDays) {
    // Group by date + scope + reason to preserve distinct reasons on the same day
    const key = `${excluded.date}||${excluded.scope}||${excluded.reason ?? ''}`
    const current = rows.get(key)

    if (excluded.scope === 'global') {
      if (!current) {
        rows.set(key, { date: excluded.date, scope: 'global', reason: excluded.reason })
      }
      continue
    }

    if (excluded.scope === 'semester') {
      const selectedSemesters = current?.selectedSemesters ?? []
      rows.set(key, {
        date: excluded.date,
        scope: 'semester',
        reason: excluded.reason,
        selectedSemesters: excluded.semester_id && !selectedSemesters.includes(excluded.semester_id)
          ? [...selectedSemesters, excluded.semester_id]
          : selectedSemesters,
      })
      continue
    }

    const subjectSelections = current?.subjectSelections ?? []
    const selectedSubjects = current?.selectedSubjects ?? []
    const subject = excluded.subject_id
    const group = excluded.group_id
    const semester = excluded.semester_id ?? ''
    const hasSelection = subjectSelections.some(selection => (
      selection.subject === subject
      && selection.group_code === group
      && selection.semester === semester
    ))

    rows.set(key, {
      date: excluded.date,
      scope: 'subject',
      reason: excluded.reason,
      selectedSubjects: subject && !selectedSubjects.includes(subject)
        ? [...selectedSubjects, subject]
        : selectedSubjects,
      subjectSelections: subject && group && !hasSelection
        ? [...subjectSelections, { subject, group_code: group, semester }]
        : subjectSelections,
    })
  }

  return Array.from(rows.values())
}
