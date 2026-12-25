import { useClosingNumbers } from '@/api/hooks/useIntensiveCourses'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DECISION_LABELS, closeConsequence, closingRows, type CloseDecision, type Course } from '@/lib/intensiveStaff'
import { apiErrorMessage } from '@/lib/userCredentials'

/**
 * The decision about a course, with what the server says it would do, before accepting it. Open while `decision` is set;
 * the parent clears it when the request settles.
 */
export function CloseCourseDialog({ course, decision, pending, onConfirm, onCancel }: {
  course: Course; decision: CloseDecision | null; pending: boolean; onConfirm: (decision: CloseDecision) => void; onCancel: () => void
}) {
  const closing = useClosingNumbers(course.id, decision !== null)
  // Numbers of an earlier read are never shown while they are asked again.
  const numbers = closing.isFetching || closing.isError ? undefined : closing.data
  return (
    <ConfirmAlertDialog
      summary={decision ? {
        title: DECISION_LABELS[decision],
        confirmLabel: DECISION_LABELS[decision],
        tone: decision === 'not_open' ? 'destructive' : 'default',
        blocked: !numbers,
        rows: [
          { label: 'Curso', value: `${course.subject.code} · ${course.term_code}` },
          { label: 'Necesarios', value: String(course.required_enrolled) },
          ...(numbers ? closingRows(numbers, decision) : []),
        ],
        consequence: numbers ? closeConsequence(course, numbers, decision).join(' ') : null,
      } : null}
      pending={pending}
      onConfirm={() => { if (decision) onConfirm(decision) }}
      onCancel={onCancel}
    >
      {closing.isFetching && <p role="status" className="text-sm text-muted-foreground">Calculando lo que pasará…</p>}
      {closing.isError && !closing.isFetching && (
        <Alert variant="error" role="alert">
          <AlertTitle>{apiErrorMessage(closing.error, 'No se pudo calcular lo que pasará.')}</AlertTitle>
          <AlertDescription>
            <Button type="button" size="sm" variant="outline" onClick={() => void closing.refetch()}>Reintentar</Button>
          </AlertDescription>
        </Alert>
      )}
    </ConfirmAlertDialog>
  )
}
