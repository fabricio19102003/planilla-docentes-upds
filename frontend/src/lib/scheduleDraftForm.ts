export interface DraftFormValues {
  program_id: string
  academic_period: string
  name: string
}

const FIELD_LABELS: Record<keyof DraftFormValues, string> = {
  program_id: 'programa',
  academic_period: 'período académico',
  name: 'nombre',
}

/** The draft fields still empty (whitespace counts as empty, as the server trims it). */
export function draftMissingFields(form: DraftFormValues): Array<keyof DraftFormValues> {
  return (Object.keys(FIELD_LABELS) as Array<keyof DraftFormValues>).filter((field) => !form[field].trim())
}

/** One message naming every missing field, or null when the form can be sent. */
export function draftFormProblem(form: DraftFormValues): string | null {
  const labels = draftMissingFields(form).map((field) => FIELD_LABELS[field])
  if (!labels.length) return null
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} y ${labels[labels.length - 1]}`
  return `Completa ${list} antes de guardar.`
}
