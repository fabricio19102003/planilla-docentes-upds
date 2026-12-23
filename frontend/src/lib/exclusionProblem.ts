// The first excluded-day row that cannot be applied, as text for an inline alert (UX wave 1, S3 / FIN H18).

interface ExclusionRowShape {
  scope: string
  selectedSemesters?: unknown[]
  subjectSelections?: unknown[]
}

export function exclusionProblem(rows: ExclusionRowShape[]): string | null {
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row.scope === 'semester' && (!row.selectedSemesters || row.selectedSemesters.length === 0)) {
      return `Exclusión #${index + 1}: selecciona al menos un semestre o cambia el alcance.`
    }
    if (row.scope === 'subject' && (!row.subjectSelections || row.subjectSelections.length === 0)) {
      return `Exclusión #${index + 1}: selecciona al menos una materia/grupo o cambia el alcance.`
    }
  }
  return null
}
