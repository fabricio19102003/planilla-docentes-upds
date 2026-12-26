import {
  Banknote, CalendarCheck, CalendarDays, CalendarRange, CircleCheck, CreditCard, Hourglass, Pencil, Target, TriangleAlert, UserRound, Users,
} from 'lucide-react'
import { useState } from 'react'

import { useCloseIntensiveCourse, useIntensiveCourse } from '@/api/hooks/useIntensiveCourses'
import { useCourseTickets, useIntensiveTicketList } from '@/api/hooks/useIntensiveTickets'
import { CloseCourseDialog } from '@/components/intensive/CloseCourseDialog'
import { CountTile, EnrollmentChip, EnrollmentMeter, SEASON_BAND, WeekGrid } from '@/components/intensive/CourseParts'
import { TicketRow } from '@/components/intensive/TicketRow'
import { TicketSheet } from '@/components/intensive/TicketSheet'
import { SectionCard, SectionHeader, StatChip } from '@/components/reenrollment/TicketParts'
import { CountUp } from '@/components/shared/CountUp'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { classesLabel, courseSeason, coursePaymentCounts } from '@/lib/intensiveCourses'
import { termLabel } from '@/lib/intensiveCoursesState'
import { closeOptions, courseStatusView, openingView, roomWarning, waitingCounts, type CloseDecision, type Course, freeNote } from '@/lib/intensiveStaff'
import { emptyTicketFilters } from '@/lib/intensiveTickets'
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

/** Requests waiting for their payment: they are not enrollments and do not count. */
function WaitingRequests({ courseId, onOpen }: { courseId: number; onOpen: (ticketId: number) => void }) {
  const query = useIntensiveTicketList({ ...emptyTicketFilters(), course_id: String(courseId), status: 'por_pagar' })
  const items = query.data?.items ?? []
  if (query.isError) return <Alert variant="error"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar las solicitudes en espera.')}</AlertTitle></Alert>
  if (!query.data) return <p role="status" className="text-sm text-muted-foreground">Cargando solicitudes…</p>
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Nadie está esperando pago.</p>
  return (
    <>
      <ul className="divide-y overflow-hidden rounded-lg border" aria-label="Solicitudes esperando pago">
        {items.map((ticket, index) => <TicketRow key={ticket.id} ticket={ticket} index={index} onOpen={onOpen} />)}
      </ul>
      {query.data.total > items.length && (
        <p className="text-xs text-muted-foreground">Se muestran {items.length} de {query.data.total}: el resto está en la pestaña «Solicitudes».</p>
      )}
    </>
  )
}

function CourseBody({ data, onOpenTicket }: { data: Course; onOpenTicket: (ticketId: number) => void }) {
  const tickets = useCourseTickets(data.id)
  const rows = tickets.data?.items ?? []
  const season = courseSeason(data.term_code) ?? 'other'
  const opening = openingView(data)
  const room = roomWarning(data)
  const payments = coursePaymentCounts(rows)
  return (
    <>
      {data.status === 'cancelled' ? (
        <Alert variant="error">
          <AlertTitle>El curso no se abrió</AlertTitle>
          {data.cancel_reason && <AlertDescription>{data.cancel_reason}</AlertDescription>}
        </Alert>
      ) : (
        <Alert variant={opening.variant === 'success' ? 'success' : 'warning'} role="status">
          {opening.variant === 'success' ? <CircleCheck aria-hidden="true" /> : <Hourglass aria-hidden="true" />}
          <AlertTitle>{opening.label}</AlertTitle>
        </Alert>
      )}
      {room && (
        <Alert variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{room}</AlertTitle>
          <AlertDescription>No se bloquea ninguna inscripción: revisa el aula del horario.</AlertDescription>
        </Alert>
      )}
      {data.payment_warning && data.status !== 'cancelled' && (
        <Alert variant="warning" role="status">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>{data.payment_warning}</AlertTitle>
        </Alert>
      )}
      <Section title="Apertura" icon={Target} tone={opening.variant === 'success' ? 'success' : 'warning'}>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Inscritos para abrir">
          <CountTile label="Necesarios" value={data.required_enrolled} tone="neutral" />
          <CountTile label="Pagados" value={data.paid_enrolled} tone="success" />
          {data.free_enrolled > 0 && <CountTile label="Sin costo" value={data.free_enrolled} tone="info" />}
          <CountTile label="Faltan" value={data.missing_enrolled} tone={data.missing_enrolled > 0 ? 'warning' : 'neutral'} />
          <CountTile label="Esperando pago" value={data.requested} tone="info" />
          <CountTile label="Pagaron, falta documento" value={data.waiting_document_paid} tone={data.waiting_document_paid > 0 ? 'warning' : 'neutral'} />
        </ul>
        <EnrollmentMeter course={data} />
        <p className="text-xs text-muted-foreground">
          Pago docente {formatBs(data.teacher_pay)} entre {formatBs(data.price)} por estudiante: hacen falta {data.required_enrolled}. Solo cuentan las inscripciones pagadas.
        </p>
        {freeNote(data.free_enrolled) && <p className="text-xs font-semibold text-foreground">{freeNote(data.free_enrolled)}</p>}
      </Section>
      <Section title="Horario" icon={CalendarDays} tone={SEASON_BAND[season].tone}>
        {data.blocks.length === 0 ? <p className="text-sm font-medium text-muted-foreground">Por definir</p> : <WeekGrid blocks={data.blocks} tone={season} />}
        <dl className="grid grid-cols-1 gap-x-4 gap-y-3 border-t pt-3 min-[420px]:grid-cols-2">
          <Fact label="Clases">{classesLabel(data)}</Fact>
          <Fact label="Horas">{data.theory_hours} de teoría · {data.practice_hours} de práctica</Fact>
        </dl>
      </Section>
      <Section title={`Inscripciones (${tickets.data?.total ?? data.paid_enrolled + data.free_enrolled})`} icon={Users} tone="info">
        {tickets.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(tickets.error, 'No se pudieron cargar las inscripciones.')}</AlertTitle></Alert>}
        {!tickets.data && !tickets.isError && <p role="status" className="text-sm text-muted-foreground">Cargando inscripciones…</p>}
        {tickets.data && rows.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay inscripciones pagadas.</p>}
        {rows.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-lg border" aria-label="Inscripciones del curso">
            {rows.map((ticket, index) => <TicketRow key={ticket.id} ticket={ticket} index={index} onOpen={onOpenTicket} />)}
          </ul>
        )}
      </Section>
      {waitingCounts(data).length > 0 && (
        <Section title="Solicitudes en espera" icon={Hourglass} tone="cyan">
          <p className="text-xs text-muted-foreground">{waitingCounts(data).join(' · ')}</p>
          <WaitingRequests courseId={data.id} onOpen={onOpenTicket} />
        </Section>
      )}
      <Section title="Pagos" icon={CreditCard} tone={data.payment_plantilla ? 'success' : 'warning'}>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2">
          <Fact label="Plantilla de pago">{data.payment_plantilla ?? <Badge variant="warning" size="sm">Sin control de pagos</Badge>}</Fact>
          <Fact label="Precio por estudiante">{formatBs(data.price)}</Fact>
          <Fact label="Pago docente">{formatBs(data.teacher_pay)}</Fact>
          <Fact label="Se puede pagar hasta">{formatDateInBolivia(data.payment_ends_on)}</Fact>
        </dl>
        {rows.length > 0 && (
          <ul aria-label="Estado de pagos de los inscritos" className="grid grid-cols-3 gap-2 border-t pt-3">
            <CountTile label="Pagado" value={payments.pagado} tone="success" />
            <CountTile label="Pendiente" value={payments.pendiente} tone="warning" />
            <CountTile label="Sin control" value={payments.sin_control} tone="neutral" />
          </ul>
        )}
      </Section>
      <Section title="Inscripción" icon={CalendarCheck} tone={data.status === 'open' ? 'primary' : 'neutral'}>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-3 min-[420px]:grid-cols-2">
          <Fact label="Fechas">{formatDateInBolivia(data.enrollment_starts_on)} al {formatDateInBolivia(data.enrollment_ends_on)}</Fact>
          {data.closed_at && <Fact label="Decidido el">{formatImportTime(data.closed_at)}</Fact>}
        </dl>
        {data.status === 'closed' && <Alert variant="info" role="status"><AlertTitle>Curso confirmado con {(data.final_enrolled ?? data.paid_enrolled) + data.free_enrolled} inscritos.</AlertTitle></Alert>}
      </Section>
    </>
  )
}

/** One intensive course: what it needs to open, its enrollments and the decision Registro takes. */
export function CourseSheet({ courseId, onClose, onEdit }: {
  courseId: number | null; onClose: () => void; onEdit: (course: Course) => void
}) {
  const detail = useIntensiveCourse(courseId)
  const close = useCloseIntensiveCourse()
  const [decision, setDecision] = useState<CloseDecision | null>(null)
  const [openTicket, setOpenTicket] = useState<number | null>(null)
  const data = detail.data
  const today = getTodayInBolivia()
  const status = data ? courseStatusView(data, today) : null
  const season = data ? courseSeason(data.term_code) ?? 'other' : 'other'
  const band = SEASON_BAND[season]
  const BandIcon = band.icon
  const options = data?.status === 'open' ? closeOptions(data, today) : null
  const blockedReason = options ? options.confirm.reason ?? options.not_open.reason : null

  const decide = (chosen: CloseDecision) => {
    if (!data || !options) return
    close.mutate({ id: data.id, decision: chosen, early: chosen === 'confirm' && options.confirm.early }, { onSettled: () => setDecision(null) })
  }
  const ask = (chosen: CloseDecision) => { close.reset(); setDecision(chosen) }

  return (
    <Sheet open={courseId !== null} onOpenChange={(open) => { if (!open) { setDecision(null); setOpenTicket(null); close.reset(); onClose() } }}>
      <SheetPopup className="sm:max-w-2xl">
        <SheetHeader data-season={data ? season : undefined} className={cn('relative shrink-0 gap-3 border-b bg-linear-to-br pt-7 max-sm:max-h-[48dvh] max-sm:overflow-y-auto', band.header)}>
          <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1.5', band.strip)} />
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {data && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', band.pill)}>
                <BandIcon aria-hidden className="size-3.5" />{termLabel(data.term_code).split(' ')[0]}
              </span>
            )}
            {status && <Badge variant={status.variant}>{status.label}</Badge>}
            {data && <span className="rounded-md border bg-card/80 px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">{data.subject.code}</span>}
          </div>
          <SheetTitle className="text-2xl font-extrabold leading-tight tracking-tight">{data ? data.subject.name : 'Curso intensivo'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {data && <>{termLabel(data.term_code)} ({data.term_code})</>}
          </SheetDescription>
          {data && (
            <ul aria-label="Datos clave" className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <EnrollmentChip course={data} hint={openingView(data).label} tone={data.status === 'cancelled' ? 'destructive' : openingView(data).variant === 'success' ? 'success' : 'warning'} />
              <StatChip icon={Banknote} label="Precio por estudiante" tone="primary" value={<CountUp value={data.price} format={formatBs} />} />
              <StatChip icon={UserRound} label="Docente" tone="cyan" value={data.teacher.full_name} />
              <StatChip icon={CalendarRange} label="Clases" tone="violet" value={classesLabel(data)} />
            </ul>
          )}
        </SheetHeader>
        <SheetPanel className="space-y-5 bg-muted/30">
          {detail.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar el curso.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando curso…</p>}
          {close.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(close.error, 'No se pudo guardar la decisión.')}</AlertTitle></Alert>}
          {data && <CourseBody key={data.id} data={data} onOpenTicket={setOpenTicket} />}
        </SheetPanel>
        {data && options && (
          <SheetFooter className="max-sm:flex-row max-sm:flex-wrap max-sm:[&>button]:flex-1 sm:flex-wrap sm:items-center">
            <DisabledReason id="close-block-reason" className="max-sm:w-full sm:mr-auto sm:max-w-sm">{blockedReason}</DisabledReason>
            <Button variant="outline" onClick={() => onEdit(data)}><Pencil aria-hidden="true" />Editar curso</Button>
            <Button variant="destructive-outline" disabled={!options.not_open.allowed || close.isPending}
              aria-describedby={blockedReason ? 'close-block-reason' : undefined} onClick={() => ask('not_open')}>No abrir</Button>
            <Button disabled={!options.confirm.allowed || close.isPending}
              aria-describedby={blockedReason ? 'close-block-reason' : undefined} onClick={() => ask('confirm')}>Confirmar curso</Button>
          </SheetFooter>
        )}
        {data && <CloseCourseDialog course={data} decision={decision} pending={close.isPending} onConfirm={decide} onCancel={() => setDecision(null)} />}
        <TicketSheet ticketId={openTicket} onClose={() => setOpenTicket(null)} />
      </SheetPopup>
    </Sheet>
  )
}
