import {
  ArrowRight, ArrowRightLeft, Ban, BookOpen, CreditCard, Download, FileCheck2, History, Hourglass, IdCard, Info, Phone, Users, Wallet,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import {
  useAddNote, useAssignRequest, useDownloadRequestReceipt, useHandleRequest, useReenrollmentWindows, useRequestDetail, useRequestEvents, useStaff,
} from '@/api/hooks/useReenrollment'
import { useAuth } from '@/context/AuthContext'
import { assigneeLabel, canTake, eventTitle } from '@/lib/reenrollmentBoard'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { financialTicketPath, kindLabel, openTicketBlockReason } from '@/lib/financialTickets'
import { canAnnul, canReopen, reopenNotice } from '@/lib/reenrollmentAnnulment'
import { completeBlockReason, documentBadge, formatExpiry, identityBadge, identityBlockReason, regularizadoBadge } from '@/lib/migrationDocumentsState'
import {
  formatBs, formatImportTime, groupCodeShift, lastImportLabel, mainGroupChangeOf, manualReviewText, paymentBadge, paymentBlockReason, paymentTone, planReviewNotice, requestStatus,
  OBSERVATION_REASONS, observationBlockReason, observationReady, type Assignee, type ObservationReason, type SheetTone,
} from '@/lib/reenrollmentState'
import { observationHint, subjectChangeBlock } from '@/lib/reenrollmentWaiting'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { DisabledReason } from '@/components/shared/DisabledReason'
import { SubmissionReview } from '@/components/migration-documents/SubmissionReview'
import { AnnulRequestForm } from './AnnulRequestForm'
import { RecursadoScheduling } from './RecursadoScheduling'
import { SemesterGroups } from './RequestGroups'
import { AssigneeAvatar, EVENT_ICONS, STATUS_BAND, SectionCard, SectionHeader } from './TicketParts'

/** A request still waiting for its payment: Registro can read it, not work on it. */
const WAITING_BAND = { header: 'from-info/28 via-info/10 to-card', strip: 'bg-info', pill: 'bg-solid-info text-white', icon: Hourglass }

/** A topic of the sheet: a card with a tinted header and an icon in the colour of its topic. */
function Section({ title, icon, tone = 'neutral', id, children }: {
  title: string; icon: React.ComponentProps<typeof SectionHeader>['icon']; tone?: SheetTone
  /** Makes the section reachable from the footer («Ir a…») and from «Observar». */
  id?: string; children: React.ReactNode
}) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} tabIndex={id ? -1 : undefined} className="scroll-mt-3 overflow-hidden rounded-xl border bg-card shadow-xs/5 outline-none">
      <SectionHeader icon={icon} title={title} tone={tone} id={id ? `${id}-title` : undefined} />
      <SectionCard>{children}</SectionCard>
    </section>
  )
}

/** Scrolls the sheet to a section and moves the focus there (to `focusId` when given), so keyboard and screen reader users arrive too. */
function goToSection(id: string, focusId = id) {
  const section = document.getElementById(id)
  if (!section) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
  document.getElementById(focusId)?.focus({ preventScroll: true })
}

/** Where each reason that blocks «Marcar como realizada» is solved. */
const BLOCK_TARGETS = {
  migration: { id: 'request-migration', label: 'Ir a documentos migratorios' },
  identity: { id: 'request-identity', label: 'Ir a revisar la cédula' },
  payment: { id: 'request-payment', label: 'Ir a pago' },
  schedule: { id: 'request-groups', label: 'Ir a asignar grupos' },
} as const

/** Who is responsible for the ticket: take it, hand it to a colleague or free it. Sits inline in the sheet header. */
function AssigneeControl({ requestId, assignee }: { requestId: number; assignee: Assignee | null }) {
  const { user } = useAuth()
  const staff = useStaff()
  const assign = useAssignRequest()
  const set = (userId: number | null) => assign.mutate({ id: requestId, userId })
  const assigneeItems = [{ value: null, label: 'Sin asignar' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]
  return (
    <div className="space-y-2 rounded-xl border bg-card/80 px-3 py-2 shadow-xs/5" role="group" aria-label="Responsable">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <AssigneeAvatar assignee={assignee} size="md" />
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Responsable</span>
        <span className={assignee ? 'text-sm font-semibold text-foreground' : 'text-sm text-muted-foreground'}>{assigneeLabel(assignee)}</span>
        <span className="flex items-center gap-1">
          {canTake(assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={assign.isPending} onClick={() => set(user.id)}>Tomar</Button>}
          {assignee && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => set(null)}>Quitar</Button>}
        </span>
        <span className="ml-auto flex min-w-48 items-center gap-2 max-sm:min-w-0 max-sm:flex-1">
          <Label htmlFor="assignee-select" className="shrink-0 text-xs text-muted-foreground">Asignar a</Label>
          <Select value={assignee ? String(assignee.id) : null} items={assigneeItems} disabled={assign.isPending || !staff.data}
            onValueChange={(value) => set(value ? Number(value) : null)}>
            <SelectTrigger id="assignee-select" size="sm" className="min-w-0 flex-1 sm:w-48 sm:flex-none"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {assigneeItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </span>
      </div>
      {assign.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo cambiar el responsable.')}</AlertTitle></Alert>}
    </div>
  )
}

/** Chronological history of the request with the internal note composer; notes never reach the student. */
function HistorySection({ requestId }: { requestId: number }) {
  const events = useRequestEvents(requestId)
  const addNote = useAddNote()
  const [note, setNote] = useState('')
  const text = note.trim()
  return (
    <Section title="Historial y notas internas" icon={History} tone="neutral">
      {events.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(events.error, 'No se pudo cargar el historial.')}</AlertTitle></Alert>}
      {!events.data && !events.isError && <p role="status" className="text-sm text-muted-foreground">Cargando historial…</p>}
      {events.data && (
        <ol className="space-y-4" aria-label="Historial">
          {events.data.map((event, index) => {
            const change = mainGroupChangeOf(event)
            const { icon: Icon, tone } = change ? { icon: ArrowRightLeft, tone: 'bg-primary/14 text-tone-primary-foreground' } : EVENT_ICONS[event.kind]
            return (
              <li key={event.id} className="relative flex gap-3 text-sm">
                {index < events.data.length - 1 && <span aria-hidden="true" className="absolute left-3 top-7 -bottom-4 w-px bg-border" />}
                <span aria-hidden="true" className={cn('z-10 inline-flex size-6 shrink-0 items-center justify-center rounded-full', tone)}>
                  <Icon aria-hidden className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground">{change ? `${event.actor_name} · Cambió el grupo principal` : eventTitle(event)}</p>
                  <p className="text-xs text-muted-foreground">{formatImportTime(event.created_at)}</p>
                  {change && (
                    <div className="mt-1 space-y-1 rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1.5" data-event="main_group_changed">
                      <p className="flex items-center gap-1.5 font-semibold text-foreground">
                        <span>{change.fromCode}</span><ArrowRight aria-hidden className="size-3.5 text-muted-foreground" /><span>{change.toCode}</span>
                      </p>
                      {change.reason && <p className="whitespace-pre-wrap"><span className="text-muted-foreground">Motivo: </span>{change.reason}</p>}
                      {change.unassigned.length > 0 && (
                        <p><span className="text-muted-foreground">Volvieron a «Por asignar»: </span>{change.unassigned.map((item) => `${item.subject_name} (${item.subject_code})`).join(', ')}</p>
                      )}
                    </div>
                  )}
                  {!change && event.message && <p className={cn('mt-1 whitespace-pre-wrap rounded-md border px-2.5 py-1.5', event.kind === 'note' ? 'border-info/30 bg-info/8' : 'bg-muted/60')}>{event.message}</p>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      <form
        className="space-y-2 border-t pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (text) addNote.mutate({ id: requestId, message: text }, { onSuccess: () => setNote('') })
        }}
      >
        <Label htmlFor="request-note">Nota interna</Label>
        <Textarea id="request-note" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)}
          placeholder="Solo la ve el personal de Registro; el estudiante no la recibe." />
        <Button type="submit" size="sm" disabled={addNote.isPending || text.length === 0}>Agregar nota</Button>
        {addNote.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(addNote.error, 'No se pudo guardar la nota.')}</AlertTitle></Alert>}
      </form>
    </Section>
  )
}

/** Request detail with the staff actions: assign, mark done, observe or annul with a reason, reopen, add notes. */
export function RequestSheet({ requestId, onClose, startObserving = false, startAnnulling = false }: {
  requestId: number | null; onClose: () => void
  /** Open with the observation form already shown (a card dropped on «Observada»). */
  startObserving?: boolean
  /** Open with the annulment form already shown («Anular» of «Esperando pago»). */
  startAnnulling?: boolean
}) {
  const detail = useRequestDetail(requestId)
  const handle = useHandleRequest()
  const receipt = useDownloadRequestReceipt()
  const [observing, setObserving] = useState(startObserving)
  const [annulling, setAnnulling] = useState(startAnnulling)
  const [chosenReason, setReason] = useState<ObservationReason | ''>('')
  const [message, setMessage] = useState('')
  const windows = useReenrollmentWindows()
  const data = detail.data
  const waiting = (data?.status as string | undefined) === 'por_pagar'
  // A choice still waiting for its payment can only be sent back to change its subjects.
  const reason = waiting ? 'cambio_materias' : chosenReason
  const closedReason = subjectChangeBlock(reason, windows.data?.find((item) => item.id === data?.window_id)?.is_open)
  const planReview = planReviewNotice(data?.snapshot.plans?.semester)
  const blockReason = completeBlockReason(data?.migration)
  const identityReason = identityBlockReason(data?.document)
  const ticket = data?.open_financial_ticket
  const ticketReason = openTicketBlockReason(ticket)
  const paymentReason = paymentBlockReason(data?.payment)
  const scheduleReason = data && data.unscheduled_count > 0 ? `Asigna grupo a las ${data.unscheduled_count} materia(s) de recursado o pendientes` : null
  const regularizado = data ? regularizadoBadge(data.migration) : null
  const band = waiting ? WAITING_BAND : STATUS_BAND[data?.status ?? 'anulada']
  const BandIcon = band.icon

  // «Observar» takes you to the form (it is the last card of a long sheet) and puts the focus on its first field.
  useEffect(() => {
    if (observing && data) goToSection('request-observe', waiting ? 'observation-message' : 'observation-reason')
  }, [observing, data?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (annulling && data) goToSection('request-annul', 'annul-reason')
  }, [annulling, data?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const act = (action: 'complete' | 'observe' | 'reopen') => {
    if (requestId === null) return
    handle.mutate(
      { id: requestId, action, reason: reason || undefined, message: message.trim() },
      { onSuccess: () => { setObserving(false); setMessage(''); setReason('') } },
    )
  }

  // In the order the server checks them; the first one is the one shown.
  const completeReason = blockReason ?? identityReason ?? ticketReason ?? paymentReason ?? scheduleReason
  const footerReason = data && data.status === 'pendiente' && !observing ? completeReason : null
  const footerTarget = blockReason ? BLOCK_TARGETS.migration : identityReason ? BLOCK_TARGETS.identity : paymentReason ? BLOCK_TARGETS.payment : BLOCK_TARGETS.schedule
  // The ticket is solved on its own page; every other block in a section of this sheet.
  const ticketPath = ticket && !blockReason && !identityReason ? financialTicketPath(ticket.id) : null
  const observeReason = observing ? closedReason ?? observationBlockReason(reason, message) : null
  const reopenable = data ? canReopen(data) : false
  const annullable = data ? canAnnul(data.status) : false
  // A request the student cancelled, or that lost its seat, has no staff action.
  const actionable = data !== undefined && (data.status !== 'anulada' || reopenable) && !annulling
  const annulButton = annullable && (
    <Button variant="destructive-outline" onClick={() => { setObserving(false); setAnnulling(true) }}>Anular</Button>
  )

  return (
    <Sheet open={requestId !== null} onOpenChange={(open) => { if (!open) { setObserving(false); setAnnulling(false); onClose() } }}>
      <SheetPopup className="sm:max-w-2xl lg:max-w-3xl">
        <SheetHeader data-status={data?.status} className={cn('relative shrink-0 gap-2 border-b bg-linear-to-br pt-6 pb-3 max-sm:max-h-[48dvh] max-sm:overflow-y-auto', band.header)}>
          <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1.5', band.strip)} />
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {data && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', band.pill)}>
                <BandIcon aria-hidden className="size-3.5" />{waiting ? 'Esperando pago' : requestStatus(data.status).label}
              </span>
            )}
            {data && <span className="rounded-md border bg-card/80 px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{data.id}</span>}
            {data?.student.is_foreign && <Badge variant="warning">Extranjero</Badge>}
            {data && <Badge variant={paymentBadge(data.payment.status).variant}>{paymentBadge(data.payment.status).label}</Badge>}
            {regularizado && <Badge variant={regularizado.variant}>{regularizado.label}</Badge>}
            {planReview && <Badge variant="warning">Plan diferenciado: revisar</Badge>}
          </div>
          <SheetTitle className="text-xl font-extrabold leading-tight tracking-tight">{data ? data.student.full_name : 'Solicitud de rematrícula'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {data && <>{data.student.document_number} · {data.term_code}</>}
          </SheetDescription>
          {data && (
            <ul aria-label="Datos clave" className="flex flex-wrap gap-x-5 gap-y-0.5 text-sm">
              <li><span className="text-muted-foreground">Semestre </span><span className="font-semibold text-foreground">{data.target_semester}.º</span></li>
              <li><span className="text-muted-foreground">Grupo principal </span><span className="font-semibold text-foreground">{groupCodeShift(data.main_group)}</span></li>
              <li><span className="text-muted-foreground">Plan </span><span className="font-semibold text-foreground">{data.snapshot.plans?.semester.label ?? data.snapshot.scholarship.label}</span></li>
            </ul>
          )}
          {data && !waiting && <AssigneeControl requestId={data.id} assignee={data.assignee} />}
        </SheetHeader>
        <SheetPanel className="space-y-5 bg-muted/30">
          {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar la solicitud.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando solicitud…</p>}
          {data && (
            <>
              {waiting && (
                <Alert variant="info">
                  <AlertTitle>La solicitud todavía no llegó a Registro</AlertTitle>
                  <AlertDescription>Llega sola al tablero cuando el pago completo se valida y no queda nada por revisar. Si ya pagó una parte y necesita otras materias, envíale «Cambio de materias».</AlertDescription>
                </Alert>
              )}
              {data.status === 'observada' && (
                <Alert variant="error">
                  <AlertTitle>Observada: {data.observation_label}</AlertTitle>
                  <AlertDescription>{data.observation_message}</AlertDescription>
                </Alert>
              )}
              {reopenable && (
                <Alert variant="info">
                  <Ban aria-hidden="true" />
                  <AlertTitle>{reopenNotice(data).title}</AlertTitle>
                  <AlertDescription>{reopenNotice(data).text}</AlertDescription>
                </Alert>
              )}
              {planReview && (
                <Alert variant="warning" role="alert">
                  <AlertTitle>{planReview.title}</AlertTitle>
                  {planReview.reason && <AlertDescription>{planReview.reason}. El sistema lo aplicó automáticamente.</AlertDescription>}
                </Alert>
              )}
              <Section id="request-payment" title="Pago" icon={CreditCard} tone={paymentTone(data.payment.status)}>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={paymentBadge(data.payment.status).variant}>{paymentBadge(data.payment.status).label}</Badge>
                  <span className="text-xs text-muted-foreground">{lastImportLabel(data.payment.last_import_at)}</span>
                </p>
                {data.payment.reasons.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm">{data.payment.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                )}
                {ticket && (
                  <Alert variant="warning">
                    <AlertDescription>
                      <span>Ticket financiero abierto: {kindLabel(ticket.kind)}. Hay que cerrarlo antes de marcar la solicitud como realizada.</span>
                      <Link to={financialTicketPath(ticket.id)} className="font-medium text-info-foreground underline underline-offset-4">Abrir el ticket</Link>
                    </AlertDescription>
                  </Alert>
                )}
                {data.payment.status === 'sin_configurar' && paymentReason && (
                  <Alert variant="warning"><AlertDescription>{paymentReason}.</AlertDescription></Alert>
                )}
                {data.payment.manual_review.length > 0 && (
                  <Alert variant="warning"><AlertDescription>{manualReviewText(data.payment.manual_review)}. No cuentan como pago ni bloquean.</AlertDescription></Alert>
                )}
              </Section>
              {data.migration.applies && (
                <Section id="request-migration" title="Documentos migratorios" icon={IdCard} tone="violet">
                  {data.migration.documents.length === 0
                    ? <p className="text-sm text-muted-foreground">No hay documentos requeridos activos.</p>
                    : (
                      <ul className="divide-y rounded-lg border text-sm">
                        {data.migration.documents.map((row) => (
                          <li key={row.type_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                            <span>{row.name}</span>
                            <span className="flex items-center gap-2">
                              {row.requires_expiry && row.expires_on && <span className="text-xs text-muted-foreground">Vence {formatExpiry(row.expires_on)}</span>}
                              <Badge variant={documentBadge(row.state).variant} size="sm">{documentBadge(row.state).label}</Badge>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  {blockReason && (
                    <Alert variant="warning">
                      <AlertDescription>{blockReason}. Regístralos desde el detalle del estudiante antes de marcarla como realizada.</AlertDescription>
                    </Alert>
                  )}
                  <SubmissionReview studentId={data.student.id} />
                </Section>
              )}
              {!data.student.is_foreign && (
                <Section id="request-identity" title="Cédula de identidad" icon={IdCard} tone="violet">
                  {data.document && <p><Badge variant={identityBadge(data.document.status).variant} size="sm">{identityBadge(data.document.status).label}</Badge></p>}
                  <p className="text-sm text-muted-foreground">Para marcar la rematrícula como realizada, la cédula tiene que estar aprobada.</p>
                  <SubmissionReview studentId={data.student.id} />
                </Section>
              )}
              <Section id="request-groups" title="Materias y grupos" icon={BookOpen} tone="info">
                <ul className="divide-y overflow-hidden rounded-lg border text-sm">
                  <li className="flex justify-between gap-3 bg-info/6 px-3 py-2.5 dark:bg-info/12">
                    <span className="font-medium">Semestre {data.target_semester} (materias del semestre)</span>
                    <span className="font-bold text-info-foreground">{data.main_group.code} · {data.main_group.shift}</span>
                  </li>
                </ul>
                {waiting ? data.items.length > 0 && (
                  <ul className="divide-y rounded-lg border text-sm">
                    {data.items.map((item) => <li key={item.id} className="px-3 py-2">{item.subject_name} <span className="text-muted-foreground">({item.subject_code})</span></li>)}
                  </ul>
                ) : <RecursadoScheduling request={data} />}
              </Section>
              {!waiting && (
                <Section title="Grupos del semestre" icon={Users} tone="cyan">
                  <SemesterGroups request={data} />
                </Section>
              )}
              <Section title="Beca y montos (informativo)" icon={Wallet} tone="primary">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[auto_1fr_auto_1fr] [&>dt]:text-xs [&>dt]:font-bold [&>dt]:uppercase [&>dt]:tracking-wide [&>dt]:text-muted-foreground [&>dd]:font-semibold [&>dd]:text-foreground">
                  <dt>Categoría</dt><dd>{data.snapshot.scholarship.label}</dd>
                  {data.snapshot.plans && (
                    <><dt>Plan del semestre</dt><dd>{data.snapshot.plans.semester.label} · {formatBs(data.snapshot.plans.semester.cuota)} × {data.snapshot.plans.semester.cuotas}</dd></>
                  )}
                  <dt>Promedio último período</dt><dd>{data.snapshot.scholarship.average ?? '—'}</dd>
                  <dt>Cuota</dt><dd>{formatBs(data.snapshot.scholarship.cuota)} × {data.snapshot.scholarship.cuotas}</dd>
                  <dt>Recursado</dt>
                  <dd>{data.snapshot.recursado_fee.subjects} materia(s) · {formatBs(data.snapshot.recursado_fee.total)}</dd>
                </dl>
                {!waiting && (
                  <Button variant="outline" size="sm" disabled={receipt.isPending} onClick={() => receipt.mutate(data.id)}>
                    <Download aria-hidden="true" />Descargar comprobante (PDF)
                  </Button>
                )}
                {receipt.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo descargar el comprobante.</AlertTitle></Alert>}
              </Section>
              <Section title="Contacto" icon={Phone} tone="cyan">
                <p className="text-sm">{data.student.phone ?? 'Sin celular'} · {data.student.personal_email ?? data.student.academic_email ?? 'Sin correo'}</p>
              </Section>
              <HistorySection requestId={data.id} />
              {observing && (
                <Section id="request-observe" title={waiting ? 'Cambio de materias' : 'Observar solicitud'} icon={FileCheck2} tone="destructive">
                  <div className="space-y-3">
                    {waiting ? <p className="text-sm text-muted-foreground">{observationHint(reason)}</p> : <div>
                      <Label htmlFor="observation-reason">Motivo</Label>
                      <Select value={reason || null} items={OBSERVATION_REASONS} onValueChange={(value) => setReason((value ?? '') as ObservationReason | '')}>
                        <SelectTrigger id="observation-reason"><SelectValue placeholder="Elige el motivo" /></SelectTrigger>
                        <SelectPopup>
                          {OBSERVATION_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                        </SelectPopup>
                      </Select>
                      {observationHint(reason) && <p className="mt-1 text-xs text-muted-foreground">{observationHint(reason)}</p>}
                    </div>}
                    <div>
                      <Label htmlFor="observation-message">Mensaje para el estudiante</Label>
                      <Textarea id="observation-message" value={message} onChange={(event) => setMessage(event.target.value)}
                        placeholder="Ej: Presenta en Registro tu carnet de extranjero vigente." />
                    </div>
                  </div>
                </Section>
              )}
              {annulling && annullable && (
                <Section id="request-annul" title="Anular solicitud" icon={Ban} tone="destructive">
                  <AnnulRequestForm request={{ id: data.id, name: data.student.full_name, group: groupCodeShift(data.main_group) }}
                    onDone={() => setAnnulling(false)} />
                </Section>
              )}
              {handle.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(handle.error, 'No se pudo actualizar la solicitud.')}</AlertTitle></Alert>}
            </>
          )}
        </SheetPanel>
        {actionable && (
          <SheetFooter className="sm:flex-wrap sm:items-center">
            {footerReason && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:mr-auto sm:max-w-md">
                <p id="complete-block-reason" role="status" className="flex items-start gap-1.5 text-sm text-warning-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />{footerReason}
                </p>
                {ticketPath
                  ? <Button size="xs" variant="outline" render={<Link to={ticketPath} />}>Ver ticket</Button>
                  : <Button type="button" size="xs" variant="outline" onClick={() => goToSection(footerTarget.id)}>{footerTarget.label}</Button>}
              </div>
            )}
            <DisabledReason id="observe-block-reason" className="sm:mr-auto sm:max-w-md">{observeReason}</DisabledReason>
            {observing ? (
              <>
                <Button variant="outline" onClick={() => setObserving(false)}>Cancelar</Button>
                <Button disabled={handle.isPending || closedReason !== null || !observationReady(reason, message)} aria-describedby={observing ? 'observe-block-reason' : undefined} onClick={() => act('observe')}>Enviar observación</Button>
              </>
            ) : waiting ? (
              <>
                {annulButton}
                <Button variant="outline" onClick={() => setObserving(true)}>Cambio de materias</Button>
              </>
            ) : data.status === 'pendiente' ? (
              <>
                {annulButton}
                <Button variant="outline" onClick={() => { setReason(''); setObserving(true) }}>Observar</Button>
                <Button
                  disabled={handle.isPending || completeReason !== null}
                  aria-describedby={footerReason ? 'complete-block-reason' : undefined}
                  onClick={() => act('complete')}
                >
                  Marcar como realizada
                </Button>
              </>
            ) : (
              <>
                {annulButton}
                <Button variant="outline" disabled={handle.isPending} onClick={() => act('reopen')}>
                  {reopenable ? 'Reabrir' : 'Reabrir como pendiente'}
                </Button>
              </>
            )}
          </SheetFooter>
        )}
      </SheetPopup>
    </Sheet>
  )
}
