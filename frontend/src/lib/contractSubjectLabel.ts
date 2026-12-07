export type ContractActivityKind = 'theory' | 'practice'

const ACTIVITY_LABELS: Record<ContractActivityKind, string> = { theory: 'Teórica', practice: 'Práctica' }
const PRACTICE_SUFFIX = /[\s\-–—]*\bpr[aá]ctica\b[\s\-–—]*$/i

/**
 * Subject as the contract's designation table states it: «<Materia> Práctica» or «<Materia> Teórica».
 * A «PRACTICA» / «- PRACTICA» suffix that the designation already carries is not repeated.
 * Keep in sync with `contract_subject_label` in backend/app/services/contract_pdf.py.
 */
export function contractSubjectLabel(subjectLabel: string, activity: ContractActivityKind): string {
  let subject = subjectLabel.trim().replace(/\s+/g, ' ')
  if (activity === 'practice') subject = subject.replace(PRACTICE_SUFFIX, '').trim() || subject
  return `${subject} ${ACTIVITY_LABELS[activity]}`
}
