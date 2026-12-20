import { CheckCircle2, XCircle } from 'lucide-react'
import { useState } from 'react'

import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { closeBlockReason, closeNeedsDecision, closeReady, minEnrollmentLabel, type CloseDecision, type StaffCourse } from '@/lib/intensiveCourses'
import { formatBs } from '@/lib/reenrollmentState'
import { cn } from '@/lib/utils'

const CANCEL_REASON = 'Curso cancelado por no alcanzar el mínimo'

function consequences(course: StaffCourse): Record<CloseDecision, { label: string; icon: typeof CheckCircle2; text: string }> {
  return {
    confirm: {
      label: 'Confirmar el curso', icon: CheckCircle2,
      text: `El curso se dicta con los ${course.enrolled} inscritos. El precio queda fijo en ${formatBs(course.price.amount)} por estudiante (el calculado con los inscritos de hoy) y los pagos se controlan contra el reporte.`,
    },
    cancel: {
      label: 'Cancelar el curso', icon: XCircle,
      text: `El curso pasa a «Cancelado» y las ${course.enrolled} inscripciones quedan anuladas con el motivo «${CANCEL_REASON}». Los estudiantes lo ven en su portal.`,
    },
  }
}

function DecisionBody({ course, pending, error, onConfirm, onCancel }: {
  course: StaffCourse; pending: boolean; error: string | null; onConfirm: (decision: CloseDecision | '') => void; onCancel: () => void
}) {
  const [decision, setDecision] = useState<CloseDecision | ''>('')
  const options = consequences(course)
  const blockReason = closeBlockReason(course, decision)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Cerrar por debajo del mínimo</DialogTitle>
        <DialogDescription>
          {course.subject.code} · {course.term_code}: {minEnrollmentLabel(course)}. Registro decide qué pasa con el curso antes de cerrar la inscripción.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-3">
        <div role="radiogroup" aria-label="Decisión sobre el curso" className="space-y-2">
          {(Object.keys(options) as CloseDecision[]).map((value) => {
            const option = options[value]
            const Icon = option.icon
            const selected = decision === value
            return (
              <button
                key={value} type="button" role="radio" aria-checked={selected} disabled={pending} onClick={() => setDecision(value)}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60',
                  selected ? (value === 'cancel' ? 'border-destructive/50 bg-destructive/8' : 'border-success/50 bg-success/8') : 'hover:bg-muted/50',
                )}
              >
                <span
                  aria-hidden data-testid="close-radio-indicator" data-checked={selected ? '' : undefined}
                  className="mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full border border-input bg-background data-checked:border-primary data-checked:bg-primary"
                >
                  {selected && <span className="size-1.5 rounded-full bg-primary-foreground" />}
                </span>
                <Icon aria-hidden className={cn('mt-0.5 size-5 shrink-0', value === 'cancel' ? 'text-destructive-foreground' : 'text-success-foreground')} />
                <span className="space-y-1">
                  <span className="block text-sm font-semibold text-foreground">{option.label}</span>
                  <span className="block text-sm text-muted-foreground">{option.text}</span>
                </span>
              </button>
            )
          })}
        </div>
        <p className="text-sm text-muted-foreground">Después de cerrar no se puede inscribir ni cancelar la inscripción, ni editar el curso. No se puede deshacer.</p>
        {error && <Alert variant="error" role="alert"><AlertTitle>{error}</AlertTitle></Alert>}
      </DialogPanel>
      <DialogFooter>
        <DisabledReason id="close-block-reason" className="sm:mr-auto">{blockReason}</DisabledReason>
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>Volver</Button>
        <Button type="button" variant={decision === 'cancel' ? 'destructive' : 'default'} loading={pending} disabled={!closeReady(course, decision)}
          aria-describedby={blockReason ? 'close-block-reason' : undefined} onClick={() => onConfirm(decision)}>
          Cerrar inscripción
        </Button>
      </DialogFooter>
    </>
  )
}

/**
 * Close flow of a course: below its minimum Registro must choose «Confirmar el curso» or «Cancelar el curso»;
 * otherwise a plain confirmation. Open while `course` is set; the parent clears it when the request settles.
 */
export function CloseCourseDialog({ course, pending, error, onConfirm, onCancel }: {
  course: StaffCourse | null; pending: boolean; error: string | null
  onConfirm: (decision: CloseDecision | '') => void; onCancel: () => void
}) {
  if (course && closeNeedsDecision(course)) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open && !pending) onCancel() }}>
        <DialogPopup className="max-w-lg">
          <DecisionBody key={course.id} course={course} pending={pending} error={error} onConfirm={onConfirm} onCancel={onCancel} />
        </DialogPopup>
      </Dialog>
    )
  }
  return (
    <ConfirmAlertDialog
      summary={course ? {
        title: 'Cerrar inscripción', confirmLabel: 'Cerrar inscripción',
        rows: [
          { label: 'Curso', value: `${course.subject.code} · ${course.term_code}` },
          { label: 'Inscritos', value: minEnrollmentLabel(course) },
          { label: 'Precio por estudiante', value: formatBs(course.price.amount) },
        ],
        warning: `El precio queda fijo en ${formatBs(course.price.amount)} por estudiante con los ${course.enrolled} inscritos de hoy.`,
        consequence: 'Después de cerrar no se puede inscribir ni cancelar la inscripción, ni editar el curso. No se puede deshacer.',
      } : null}
      pending={pending}
      onConfirm={() => onConfirm('')}
      onCancel={onCancel}
    />
  )
}
