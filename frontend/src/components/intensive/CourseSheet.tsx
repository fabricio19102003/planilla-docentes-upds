import { useState } from 'react'

import { useCloseIntensiveCourse, useIntensiveCourse } from '@/api/hooks/useIntensiveCourses'
import { useCourseTickets } from '@/api/hooks/useIntensiveTickets'
import { CloseCourseDialog } from '@/components/intensive/CloseCourseDialog'
import { TicketRow } from '@/components/intensive/TicketRow'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import {
  blockLabel,
  classesLabel,
  closeNeedsDecision,
  minEnrollmentLabel,
  minEnrollmentNotice,
  sortBlocks,
  staffCourseStatus,
  type CloseDecision,
  type StaffCourse,
} from '@/lib/intensiveCourses'
import { priceLabel, seatsLabel, termLabel } from '@/lib/intensiveCoursesState'
import { formatBs } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

/** Enrolled students of one intensive course as tickets, with the staff actions: edit and close the enrollment. */
export function CourseSheet({ courseId, onClose, onEdit }: {
  courseId: number | null; onClose: () => void; onEdit: (course: StaffCourse) => void
}) {
  const detail = useIntensiveCourse(courseId)
  const tickets = useCourseTickets(courseId)
  const close = useCloseIntensiveCourse()
  const [closing, setClosing] = useState(false)
  const [openTicket, setOpenTicket] = useState<number | null>(null)
  const data = detail.data
  const status = data ? staffCourseStatus(data, getTodayInBolivia()) : null
  const notice = data ? minEnrollmentNotice(data) : null
  const rows = tickets.data?.items ?? []

  const closeCourse = (decision: CloseDecision | '') => {
    if (!data) return
    close.mutate({ course: data, decision }, {
      onSuccess: () => setClosing(false),
      onError: () => { if (!closeNeedsDecision(data)) setClosing(false) },
    })
  }

  return (
    <Sheet open={courseId !== null} onOpenChange={(open) => { if (!open) { setClosing(false); setOpenTicket(null); close.reset(); onClose() } }}>
      <SheetPopup className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{data ? `${data.subject.name}` : 'Curso intensivo'}</SheetTitle>
          <SheetDescription>
            {data && status && (
              <span className="flex flex-wrap items-center gap-2">
                {data.subject.code} · {termLabel(data.term_code)} ({data.term_code})
                <Badge variant={status.variant}>{status.label}</Badge>
              </span>
            )}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-5">
          {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar el curso.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando curso…</p>}
          {data && (
            <>
              {data.status === 'cancelled' && (
                <Alert variant="error">
                  <AlertTitle>Curso cancelado</AlertTitle>
                  <AlertDescription>{data.cancel_reason ?? 'Curso cancelado por no alcanzar el mínimo'}</AlertDescription>
                </Alert>
              )}
              {notice && (
                <Alert variant="warning">
                  <AlertTitle>{notice}</AlertTitle>
                  <AlertDescription>Hay {minEnrollmentLabel(data)}. Al cerrar la inscripción, Registro decide si el curso se dicta o se cancela.</AlertDescription>
                </Alert>
              )}
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <dt className="text-muted-foreground">Docente</dt><dd>{data.teacher.full_name}</dd>
                <dt className="text-muted-foreground">Inscripción</dt>
                <dd>{formatDateInBolivia(data.enrollment_starts_on)} al {formatDateInBolivia(data.enrollment_ends_on)}</dd>
                <dt className="text-muted-foreground">Clases</dt><dd>{classesLabel(data)}</dd>
                <dt className="text-muted-foreground">Horario</dt>
                <dd>
                  {data.blocks.length === 0 ? 'Por definir' : (
                    <ul className="space-y-0.5">{sortBlocks(data.blocks).map((block) => <li key={block.id}>{blockLabel(block)}</li>)}</ul>
                  )}
                </dd>
                <dt className="text-muted-foreground">Inscritos</dt><dd>{seatsLabel(data)}</dd>
                <dt className="text-muted-foreground">Mínimo</dt>
                <dd>{minEnrollmentLabel(data)}</dd>
                <dt className="text-muted-foreground">Plantilla de pago</dt>
                <dd>{data.payment_plantilla ?? <Badge variant="warning" size="sm">Sin control de pagos</Badge>}</dd>
                <dt className="text-muted-foreground">Horas</dt><dd>{data.theory_hours} de teoría · {data.practice_hours} de práctica</dd>
                <dt className="text-muted-foreground">Pago docente</dt><dd>{formatBs(data.teacher_pay)}</dd>
                <dt className="text-muted-foreground">Precio por estudiante</dt><dd className="font-medium">{priceLabel(data.price)}</dd>
              </dl>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-foreground">Inscripciones ({tickets.data?.total ?? data.enrolled})</h3>
                {tickets.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar las inscripciones.')}</AlertTitle></Alert>}
                {!tickets.data && !tickets.isError && <p role="status" className="text-sm text-muted-foreground">Cargando inscripciones…</p>}
                {tickets.data && rows.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay estudiantes inscritos.</p>}
                {rows.length > 0 && (
                  <ul className="divide-y rounded-lg border" aria-label="Inscripciones del curso">
                    {rows.map((ticket) => <TicketRow key={ticket.id} ticket={ticket} onOpen={setOpenTicket} />)}
                  </ul>
                )}
              </section>
              {close.isError && !closing && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(close.error, 'No se pudo cerrar la inscripción.')}</AlertTitle></Alert>}
              {data.status === 'closed' && <Alert variant="info"><AlertTitle>Inscripción cerrada: el precio quedó fijo.</AlertTitle></Alert>}
            </>
          )}
        </SheetPanel>
        {data && data.status === 'open' && (
          <SheetFooter>
            <Button variant="outline" onClick={() => onEdit(data)}>Editar curso</Button>
            <Button disabled={close.isPending} onClick={() => { close.reset(); setClosing(true) }}>Cerrar inscripción</Button>
          </SheetFooter>
        )}
        <CloseCourseDialog
          course={closing && data ? data : null}
          pending={close.isPending}
          error={close.isError ? apiErrorMessage(close.error, 'No se pudo cerrar la inscripción.') : null}
          onConfirm={closeCourse}
          onCancel={() => setClosing(false)}
        />
        <TicketSheet ticketId={openTicket} onClose={() => setOpenTicket(null)} />
      </SheetPopup>
    </Sheet>
  )
}
