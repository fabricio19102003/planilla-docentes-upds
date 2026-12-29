import { BookOpen, CalendarClock, CreditCard, ExternalLink, FileCheck2, History, Hourglass, Info } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveCourse } from '@/api/hooks/useIntensiveCourses'
import { useAddTicketNote, useAnnulTicket, useAssignTicket, useHandleTicket, useIntensiveStaff, useIntensiveTicket } from '@/api/hooks/useIntensiveTickets'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { TicketPaymentCell } from '@/components/intensive/TicketRow'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { AssigneeAvatar, EVENT_ICONS, STATUS_BAND, SectionCard, SectionHeader, StatChip } from '@/components/reenrollment/TicketParts'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import {
  TICKET_OBSERVATION_REASONS, canReopen, completeBlockReason, observationBlockReason, observationReady, reopenBlockReason, ticketPaymentBadge, ticketPaymentNote, ticketPaymentTone,
  ticketStatusView, type TicketDetail, type TicketObservationReason,
} from '@/lib/intensiveTickets'
import { assigneeLabel, canTake, eventTitle } from '@/lib/reenrollmentBoard'
import { annulConsequence, annulProblem } from '@/lib/intensiveStaff'
import { formatImportTime, type Assignee, type SheetTone } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

/** A request still waiting for its payment: it can be annulled, not handled. */
const WAITING_BAND = { header: 'from-info/28 via-info/10 to-card', strip: 'bg-info', pill: 'bg-solid-info text-white', icon: Hourglass }

/** Annul with a reason, saying first what it does to the money. */
function AnnulForm({ ticket, onDone }: { ticket: TicketDetail; onDone: () => void }) {
  const annul = useAnnulTicket()
  const taken = useTakenFrom()
  const [reason, setReason] = useState('')
  const problem = annulProblem(reason)
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => { event.preventDefault(); if (!problem) annul.mutate({ id: ticket.id, reason: reason.trim() }, { onSuccess: () => { taken.tell(ticket.assignee); onDone() } }) }}
    >
      <Alert variant="warning" role="note">
        <AlertDescription>{annulConsequence(ticket)}</AlertDescription>
      </Alert>
      <div>
        <Label htmlFor="annul-reason">Motivo de la anulación</Label>
        <Textarea id="annul-reason" value={reason} maxLength={500} autoFocus onChange={(event) => { annul.reset(); setReason(event.target.value) }} />
        <p className="mt-1 text-xs text-muted-foreground">{reason && problem ? problem : 'El estudiante lee este motivo.'}</p>
      </div>
      {annul.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(annul.error, 'No se pudo anular.')}</AlertTitle></Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={annul.isPending} onClick={onDone}>Volver</Button>
        <Button type="submit" variant="destructive" disabled={problem !== null} loading={annul.isPending}>Anular</Button>
      </div>
    </form>
  )
}

/** A topic of the sheet: a card with a tinted header and an icon in the colour of its topic. */
function Section({ title, icon, tone = 'neutral', children }: {
  title: string; icon: React.ComponentProps<typeof SectionHeader>['icon']; tone?: SheetTone; children: React.ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-xs/5">
      <SectionHeader icon={icon} title={title} tone={tone} />
      <SectionCard>{children}</SectionCard>
    </section>
  )
}

/** Who is responsible for the ticket: take it, hand it to a colleague or free it. */
function AssigneeControl({ ticketId, assignee }: { ticketId: number; assignee: Assignee | null }) {
  const { user } = useAuth()
  const staff = useIntensiveStaff()
  const assign = useAssignTicket()
  const set = (userId: number | null) => assign.mutate({ id: ticketId, userId })
  const assigneeItems = [{ value: null, label: 'Sin asignar' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]
  return (
    <div className="space-y-2 rounded-xl border bg-card/80 p-3 shadow-xs/5" role="group" aria-label="Responsable">
      <div className="flex flex-wrap items-center gap-2">
        <AssigneeAvatar assignee={assignee} size="md" />
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Responsable</span>
        <span className={assignee ? 'text-sm font-semibold text-foreground' : 'text-sm text-muted-foreground'}>{assigneeLabel(assignee)}</span>
        <span className="ml-auto flex items-center gap-1">
          {canTake(assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={assign.isPending} onClick={() => assign.mutate({ id: ticketId, userId: user.id, expectedUserId: assignee?.id ?? null })}>Tomar</Button>}
          {assignee && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => set(null)}>Quitar</Button>}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="ticket-assignee-select" className="shrink-0 text-xs text-muted-foreground">Asignar a</Label>
        <Select value={assignee ? String(assignee.id) : null} items={assigneeItems} disabled={assign.isPending || !staff.data}
          onValueChange={(value) => set(value ? Number(value) : null)}>
          <SelectTrigger id="ticket-assignee-select" size="sm" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectPopup>
            {assigneeItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
          </SelectPopup>
        </Select>
      </div>
      {assign.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo cambiar el responsable.')}</AlertTitle></Alert>}
    </div>
  )
}

/** Chronological history with the internal note composer; notes never reach the student. */
function HistorySection({ ticketId, events }: { ticketId: number; events: NonNullable<ReturnType<typeof useIntensiveTicket>['data']>['events'] }) {
  const addNote = useAddTicketNote()
  const [note, setNote] = useState('')
  const text = note.trim()
  return (
    <Section title="Historial y notas internas" icon={History} tone="neutral">
      <ol className="space-y-4" aria-label="Historial">
        {events.map((event, index) => {
          const { icon: Icon, tone } = EVENT_ICONS[event.kind] ?? EVENT_ICONS.note
          return (
            <li key={event.id} className="relative flex gap-3 text-sm">
              {index < events.length - 1 && <span aria-hidden="true" className="absolute left-3 top-7 -bottom-4 w-px bg-border" />}
              <span aria-hidden="true" className={cn('z-10 inline-flex size-6 shrink-0 items-center justify-center rounded-full', tone)}>
                <Icon aria-hidden className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">{eventTitle(event)}</p>
                <p className="text-xs text-muted-foreground">{formatImportTime(event.created_at)}</p>
                {event.message && <p className={cn('mt-1 whitespace-pre-wrap rounded-md border px-2.5 py-1.5', event.kind === 'note' ? 'border-info/30 bg-info/8' : 'bg-muted/60')}>{event.message}</p>}
              </div>
            </li>
          )
        })}
      </ol>
      <form
        className="space-y-2 border-t pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (text) addNote.mutate({ id: ticketId, message: text }, { onSuccess: () => setNote('') })
        }}
      >
        <Label htmlFor="ticket-note">Nota interna</Label>
        <Textarea id="ticket-note" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)}
          placeholder="Solo la ve el personal de Registro; el estudiante no la recibe." />
        <Button type="submit" size="sm" disabled={addNote.isPending || text.length === 0}>Agregar nota</Button>
        {addNote.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(addNote.error, 'No se pudo guardar la nota.')}</AlertTitle></Alert>}
      </form>
    </Section>
  )
}

/** Enrollment ticket with the staff actions: assign, realizar, observe with a reason, reopen, add notes. */
export function TicketSheet({ ticketId, startObserving = false, onClose }: {
  ticketId: number | null
  /** Open with the observation form already shown. */
  startObserving?: boolean
  onClose: () => void
}) {
  const detail = useIntensiveTicket(ticketId)
  const handle = useHandleTicket()
  const taken = useTakenFrom()
  const [observing, setObserving] = useState(false)
  const [reason, setReason] = useState<TicketObservationReason | ''>('')
  const [message, setMessage] = useState('')
  const [annulling, setAnnulling] = useState<number | null>(null)
  const [seenTicket, setSeenTicket] = useState<number | null>(null)
  if (ticketId !== seenTicket) {
    setSeenTicket(ticketId)
    if (ticketId !== null && startObserving) setObserving(true)
  }
  const data = detail.data
  const course = useIntensiveCourse(data?.course.id ?? null).data
  const waiting = data?.status === 'por_pagar'
  const band = data?.status === 'por_pagar' ? WAITING_BAND : STATUS_BAND[data?.status ?? 'anulada']
  const BandIcon = band.icon
  const completeReason = data ? completeBlockReason(data, course?.status) : null
  const reopenReason = data && canReopen(data) ? reopenBlockReason(data, course?.status) : null
  const footerReason = data && !observing && !waiting ? (data.status === 'pendiente' ? completeReason : reopenReason) : null
  const observeReason = observing ? observationBlockReason(reason, message) : null
  const payment = data?.payment
  const paymentNote = payment ? ticketPaymentNote(payment) : null

  const act = (action: 'complete' | 'observe' | 'reopen') => {
    if (ticketId === null) return
    handle.mutate(
      { id: ticketId, action, reason: reason || undefined, message: message.trim() },
      { onSuccess: () => { taken.tell(data?.assignee); setObserving(false); setMessage(''); setReason('') } },
    )
  }

  return (
    <Sheet open={ticketId !== null} onOpenChange={(open) => { if (!open) { setObserving(false); setAnnulling(null); setReason(''); setMessage(''); handle.reset(); onClose() } }}>
      <SheetPopup className="sm:max-w-2xl lg:max-w-3xl">
        <SheetHeader data-status={data?.status} className={cn('relative shrink-0 gap-3 border-b bg-linear-to-br pt-7 max-sm:max-h-[48dvh] max-sm:overflow-y-auto', band.header)}>
          <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1.5', band.strip)} />
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {data && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', band.pill)}>
                <BandIcon aria-hidden className="size-3.5" />{ticketStatusView(data.status, data.payment.status).label}
              </span>
            )}
            {data && <span className="rounded-md border bg-card/80 px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{data.id}</span>}
          </div>
          <SheetTitle className="text-2xl font-extrabold leading-tight tracking-tight">{data ? data.student.full_name : 'Inscripción a curso intensivo'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {data && <>{data.student.document_number} · {data.course.subject.name} · {data.course.term_code}</>}
          </SheetDescription>
          {data && payment && (
            <ul aria-label="Datos clave" className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
              <StatChip icon={BookOpen} label="Curso" value={`${data.course.subject.code} · ${data.course.term_code}`} tone="info" />
              <StatChip icon={CreditCard} label="Pago" value={ticketPaymentBadge(payment).label} tone={ticketPaymentTone(payment.status)} />
              <StatChip icon={CalendarClock} label={waiting ? 'Pedido' : 'Inscrito'} value={formatImportTime(data.enrolled_at)} tone="cyan" />
            </ul>
          )}
          {data && <AssigneeControl ticketId={data.id} assignee={data.assignee} />}
        </SheetHeader>
        <SheetPanel className="space-y-5 bg-muted/30">
          {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar la inscripción.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando inscripción…</p>}
          {data && payment && (
            <>
              {data.observation && data.status !== 'pendiente' && data.status !== 'realizada' && (
                <Alert variant={data.status === 'observada' ? 'error' : 'info'}>
                  <AlertTitle>{data.status === 'observada' ? 'Observada' : 'Anulada'}: {data.observation.label ?? data.observation.reason}</AlertTitle>
                  <AlertDescription>{data.observation.message}</AlertDescription>
                </Alert>
              )}
              <Section title="Pago" icon={CreditCard} tone={ticketPaymentTone(payment.status)}>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <TicketPaymentCell payment={payment} />
                  {payment.plantilla && <span className="text-xs text-muted-foreground">Plantilla: {payment.plantilla}</span>}
                </p>
                {paymentNote && <p className="text-sm">{paymentNote}</p>}
                {payment.url && (
                  <a href={payment.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground underline underline-offset-4">
                    <ExternalLink aria-hidden className="size-3.5" />Portal de pagos
                  </a>
                )}
              </Section>
              <HistorySection ticketId={data.id} events={data.events} />
              {annulling === data.id && (
                <Section title={waiting ? 'Anular solicitud' : 'Anular inscripción'} icon={FileCheck2} tone="destructive">
                  <AnnulForm ticket={data} onDone={() => setAnnulling(null)} />
                </Section>
              )}
              {observing && (
                <Section title="Observar inscripción" icon={FileCheck2} tone="destructive">
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="ticket-observation-reason">Motivo</Label>
                      <Select value={reason || null} items={TICKET_OBSERVATION_REASONS} onValueChange={(value) => setReason((value ?? '') as TicketObservationReason | '')}>
                        <SelectTrigger id="ticket-observation-reason"><SelectValue placeholder="Elige el motivo" /></SelectTrigger>
                        <SelectPopup>
                          {TICKET_OBSERVATION_REASONS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                        </SelectPopup>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="ticket-observation-message">Mensaje para el estudiante</Label>
                      <Textarea id="ticket-observation-message" value={message} onChange={(event) => setMessage(event.target.value)}
                        placeholder="Ej: Presenta en Registro tu comprobante de pago." />
                    </div>
                  </div>
                </Section>
              )}
              {handle.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(handle.error, 'No se pudo actualizar la inscripción.')}</AlertTitle></Alert>}
            </>
          )}
        </SheetPanel>
        {data && (
          <SheetFooter className="sm:flex-wrap sm:items-center">
            {footerReason && (
              <p id="ticket-block-reason" role="status" className="flex items-start gap-1.5 text-sm text-warning-foreground sm:mr-auto sm:max-w-md">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" />{footerReason}
              </p>
            )}
            <DisabledReason id="observe-block-reason" className="sm:mr-auto sm:max-w-md">{observeReason}</DisabledReason>
            {data.status !== 'anulada' && !observing && annulling !== data.id && (
              <Button variant="destructive-outline" onClick={() => setAnnulling(data.id)}>Anular</Button>
            )}
            {waiting ? null : observing ? (
              <>
                <Button variant="outline" onClick={() => setObserving(false)}>Cancelar</Button>
                <Button disabled={handle.isPending || !observationReady(reason, message)} aria-describedby={observeReason ? 'observe-block-reason' : undefined} onClick={() => act('observe')}>Enviar observación</Button>
              </>
            ) : data.status === 'pendiente' ? (
              <>
                <Button variant="outline" onClick={() => { setReason(''); setObserving(true) }}>Observar</Button>
                <Button
                  disabled={handle.isPending || completeReason !== null}
                  aria-describedby={footerReason ? 'ticket-block-reason' : undefined}
                  onClick={() => act('complete')}
                >
                  Marcar como realizada
                </Button>
              </>
            ) : canReopen(data) && (
              <Button variant="outline" disabled={handle.isPending || reopenReason !== null} aria-describedby={footerReason ? 'ticket-block-reason' : undefined} onClick={() => act('reopen')}>{data.status === 'anulada' ? 'Reabrir' : 'Reabrir como pendiente'}</Button>
            )}
          </SheetFooter>
        )}
      </SheetPopup>
    </Sheet>
  )
}
