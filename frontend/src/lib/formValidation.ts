// Field-level validation of the long dialog forms (UX wave 1, S5 / FIN H15): the error sits on the field, the first
// invalid one takes focus and the summary stays next to the buttons instead of at the end of the scroll.

export interface FieldIssue {
  /** DOM id of the control the message belongs to. */
  id: string
  message: string
  /** `required` = the data is missing; `invalid` = it was typed but cannot be used. */
  kind: 'required' | 'invalid'
}

export function firstIssue(issues: FieldIssue[]): FieldIssue | null {
  return issues[0] ?? null
}

export function issueFor(issues: FieldIssue[], id: string): FieldIssue | undefined {
  return issues.find((issue) => issue.id === id)
}

export function issuesSummary(issues: FieldIssue[]): string {
  if (issues.length === 0) return ''
  const count = issues.length
  if (issues.every((issue) => issue.kind === 'required')) {
    return count === 1 ? 'Falta 1 dato obligatorio.' : `Faltan ${count} datos obligatorios.`
  }
  return count === 1 ? 'Hay 1 dato para corregir.' : `Hay ${count} datos para corregir.`
}

export function teacherFormIssues(form: { ci: string; full_name: string }): FieldIssue[] {
  const issues: FieldIssue[] = []
  if (!form.ci.trim()) issues.push({ id: 'teacher-ci', message: 'Ingresa el CI del docente.', kind: 'required' })
  if (!form.full_name.trim()) {
    issues.push({ id: 'teacher-full-name', message: 'Ingresa el nombre completo del docente.', kind: 'required' })
  }
  return issues
}

/** Scrolls the control into view and gives it focus; the dialog body is the scroll container. */
export function focusIssue(issue: FieldIssue | null): void {
  if (!issue || typeof document === 'undefined') return
  const element = document.getElementById(issue.id)
  if (!element) return
  element.scrollIntoView({ block: 'center', behavior: 'smooth' })
  element.focus({ preventScroll: true })
}
