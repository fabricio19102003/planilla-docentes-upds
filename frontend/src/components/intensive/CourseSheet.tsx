import {
  Banknote, CalendarCheck, CalendarDays, CalendarRange, CreditCard, Lock, Pencil, UserRound, Users,
} from 'lucide-react'
import { useState } from 'react'

import { useCloseIntensiveCourse, useIntensiveCourse } from '@/api/hooks/useIntensiveCourses'
import { useCourseTickets } from '@/api/hooks/useIntensiveTickets'
import { CloseCourseDialog } from '@/components/intensive/CloseCourseDialog'
import { CountTile, EnrollmentChip, EnrollmentMeter, SEASON_BAND, WeekGrid } from '@/components/intensive/CourseParts'
import { TicketRow } from '@/components/intensive/TicketRow'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { SectionCard, SectionHeader, StatChip } from '@/components/reenrollment/TicketParts'
import { CountUp } from '@/components/shared/CountUp'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import {
  classesLabel,
  closeNeedsDecision,
  courseSeason,
  minEnrollmentLabel,
  minEnrollmentNotice,
  staffCourseStatus,
  type CloseDecision,
  type StaffCourse,
} from '@/lib/intensiveCourses'
import { priceLabel, termLabel } from '@/lib/intensiveCoursesState'
import { formatBs, formatImportTime, type SheetTone } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

/** A topic of the sheet: a card with a tinted header and an icon in the colour of its topic; it lifts a little on hover. */
function Section({ title, icon, tone = 'neutral', children }: {
  title: string; icon: React.ComponentProps<typeof SectionHeader>['icon']; tone?: SheetTone; children: React.ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs/5 transition-shadow duration-200 hover:shadow-md/8 motion-reduce:transition-none">
      <SectionHeader icon={icon} title={title} tone={tone} />
      <SectionCard>{children}</SectionCard>
    </section>
  )
}

/** One fact of a section: a small label over its value. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-semibold text-foreground">{children}</dd>
    </div>
  )
}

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
  const season = data ? courseSeason(data.term_code) ?? 'other' : 'other'
  const band = SEASON_BAND[season]
  const BandIcon = band.icon
  const payments = {
    pagado: rows.filter((ticket) => ticket.payment.status === 'pagado').length,
    pendiente: rows.filter((ticket) => ticket.payment.status === 'pendiente').length,
    sin_control: rows.filter((ticket) => ticket.payment.status === 'sin_control').length,
  }
  const enrollmentTone: SheetTone = data?.status === 'cancelled' ? 'destructive' : data?.below_minimum ? 'warning' : 'success'

  const closeCourse = (decision: CloseDecision | '') => {
    if (!data) return
    close.mutate({ course: data, decision }, {
      onSuccess: () => setClosing(false),
      onError: () => { if (!closeNeedsDecision(data)) setClosing(false) },
    })
  }

  return (
    <Sheet open={courseId !== null} onOpenChange={(open) => { if (!open) { setClosing(false); setOpenTicket(null); close.reset(); onClose() } }}>
      <SheetPopup className="sm:max-w-2xl">
        <SheetHeader data-season={data ? season : undefined} className={cn('relative shrink-0 gap-3 border-b bg-linear-to-br pt-7 max-sm:max-h-[48dvh] max-sm:overflow-y-auto', band.header)}>
          <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1.5', band.strip)} />
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {data && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', band.pill)}>
                <BandIcon aria-hidden className="size-3.5" />{termLabel(data.term_code).split(' ')[0]}
              </span>
            )}
            {data && status && <Badge variant={status.variant}>{status.label}</Badge>}
            {data && <span className="rounded-md border bg-card/80 px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">{data.subject.code}</span>}
          </div>
          <SheetTitle className="text-2xl font-extrabold leading-tight tracking-tight">{data ? `${data.subject.name}` : 'Curso intensivo'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {data && <>{termLabel(data.term_code)} ({data.term_code})</>}
          </SheetDescription>
          {data && (
            <ul aria-label="Datos clave" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <EnrollmentChip course={data} minLabel={minEnrollmentLabel(data)} tone={enrollmentTone} />
              <StatChip icon={Banknote} label="Precio por estudiante" tone="primary"
                value={<><CountUp value={data.price.amount} format={formatBs} /> <span className="text-xs font-medium text-muted-foreground">({data.price.is_final ? 'fijo' : 'estimado'})</span></>} />
              <StatChip icon={UserRound} label="Docente" tone="cyan" value={data.teacher.full_name} />
              <StatChip icon={CalendarRange} label="Clases" tone="violet" value={classesLabel(data)} />
            </ul>
          )}
        </SheetHeader>
        <SheetPanel className="space-y-5 bg-muted/30">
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
              <Section title="Horario" icon={CalendarDays} tone={band.tone}>
                {data.blocks.length === 0 ? <p className="text-sm font-medium text-muted-foreground">Por definir</p> : <WeekGrid blocks={data.blocks} tone={season} />}
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 border-t pt-3 min-[420px]:grid-cols-2">
                  <Fact label="Clases">{classesLabel(data)}</Fact>
                  <Fact label="Horas">{data.theory_hours} de teoría · {data.practice_hours} de práctica</Fact>
                </dl>
              </Section>
              <Section title={`Inscripciones (${tickets.data?.total ?? data.enrolled})`} icon={Users} tone="info">
                <div className="space-y-1.5">
                  <EnrollmentMeter course={data} />
                  <p className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
                    <span>{minEnrollmentLabel(data)}</span>
                    <span className="tabular-nums">{data.enrolled} / {data.capacity} cupos</span>
                  </p>
                </div>
                {tickets.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar las inscripciones.')}</AlertTitle></Alert>}
                {!tickets.data && !tickets.isError && <p role="status" className="text-sm text-muted-foreground">Cargando inscripciones…</p>}
                {tickets.data && rows.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay estudiantes inscritos.</p>}
                {rows.length > 0 && (
                  <ul className="divide-y overflow-hidden rounded-lg border" aria-label="Inscripciones del curso">
                    {rows.map((ticket, index) => <TicketRow key={ticket.id} ticket={ticket} index={index} onOpen={setOpenTicket} />)}
                  </ul>
                )}
              </Section>
              <Section title="Pagos" icon={CreditCard} tone={data.payment_plantilla ? 'success' : 'warning'}>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2">
                  <Fact label="Plantilla de pago">{data.payment_plantilla ?? <Badge variant="warning" size="sm">Sin control de pagos</Badge>}</Fact>
                  <Fact label="Precio por estudiante">{priceLabel(data.price)}</Fact>
                  <Fact label="Pago docente">{formatBs(data.teacher_pay)}</Fact>
                </dl>
                {rows.length > 0 && (
                  <ul aria-label="Estado de pagos de los inscritos" className="grid grid-cols-3 gap-2 border-t pt-3">
                    <CountTile label="Pagado" value={payments.pagado} tone="success" />
                    <CountTile label="Pendiente" value={payments.pendiente} tone="warning" />
                    <CountTile label="Sin control" value={payments.sin_control} tone="neutral" />
                  </ul>
                )}
              </Section>
              <Section title="Cierre de inscripción" icon={CalendarCheck} tone={data.status === 'open' ? 'primary' : 'neutral'}>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2">
                  <Fact label="Inscripción">{formatDateInBolivia(data.enrollment_starts_on)} al {formatDateInBolivia(data.enrollment_ends_on)}</Fact>
                  {data.closed_at && <Fact label="Cerrada el">{formatImportTime(data.closed_at)}</Fact>}
                </dl>
                {close.isError && !closing && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(close.error, 'No se pudo cerrar la inscripción.')}</AlertTitle></Alert>}
                {data.status === 'closed' && <Alert variant="info"><AlertTitle>Inscripción cerrada: el precio quedó fijo.</AlertTitle></Alert>}
                {data.status === 'open' && (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                    Al cerrar la inscripción el precio queda fijo con los inscritos de ese día. Después no se puede inscribir ni cancelar la inscripción, ni editar el curso.
                  </p>
                )}
              </Section>
            </>
          )}
        </SheetPanel>
        {data && data.status === 'open' && (
          <SheetFooter>
            <Button variant="outline" onClick={() => onEdit(data)}><Pencil aria-hidden="true" />Editar curso</Button>
            <Button disabled={close.isPending} onClick={() => { close.reset(); setClosing(true) }}><Lock aria-hidden="true" />Cerrar inscripción</Button>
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
