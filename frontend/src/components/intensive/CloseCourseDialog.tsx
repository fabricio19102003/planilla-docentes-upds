import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { DECISION_LABELS, closeConsequence, type CloseDecision, type Course } from '@/lib/intensiveStaff'

/**
 * The decision about a course, with its consequence, before accepting it. Open while `decision` is set; the parent clears
 * it when the request settles.
 */
export function CloseCourseDialog({ course, decision, pending, onConfirm, onCancel }: {
  course: Course; decision: CloseDecision | null; pending: boolean; onConfirm: (decision: CloseDecision) => void; onCancel: () => void
}) {
  return (
    <ConfirmAlertDialog
      summary={decision ? {
        title: DECISION_LABELS[decision],
        confirmLabel: DECISION_LABELS[decision],
        tone: decision === 'not_open' ? 'destructive' : 'default',
        rows: [
          { label: 'Curso', value: `${course.subject.code} · ${course.term_code}` },
          { label: 'Inscritos que pagaron', value: String(course.paid_enrolled) },
          { label: 'Necesarios', value: String(course.required_enrolled) },
          { label: 'Esperando pago', value: String(course.requested) },
        ],
        consequence: closeConsequence(course, decision).join(' '),
      } : null}
      pending={pending}
      onConfirm={() => { if (decision) onConfirm(decision) }}
      onCancel={onCancel}
    />
  )
}
