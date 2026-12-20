import {
  ArrowRight, ArrowRightLeft, BookOpen, CreditCard, Download, FileCheck2, GraduationCap, Globe, History, IdCard, Info, Layers, Phone, Users, Wallet,
} from 'lucide-react'
import { useState } from 'react'

import {
  useAddNote, useAssignRequest, useDownloadRequestReceipt, useHandleRequest, useRequestDetail, useRequestEvents, useStaff,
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
import { completeBlockReason, documentBadge, formatExpiry, regularizadoBadge } from '@/lib/migrationDocumentsState'
import {
  OBSERVATION_REASONS, formatBs, observationBlockReason, observationReady, formatImportTime, groupCodeShift, lastImportLabel, mainGroupChangeOf, manualReviewText, paymentBadge, paymentBlockReason, paymentTone, planReviewNotice, requestStatus,
  type Assignee, type ObservationReason, type SheetTone,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { DisabledReason } from '@/components/shared/DisabledReason'
import { SubmissionReview } from '@/components/migration-documents/SubmissionReview'
import { RecursadoScheduling } from './RecursadoScheduling'
import { SemesterGroups } from './RequestGroups'
import { AssigneeAvatar, EVENT_ICONS, STATUS_BAND, SectionCard, SectionHeader, StatChip } from './TicketParts'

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

/** Who is responsible for the ticket: take it, hand it to a colleague or free it. Sits inline in the sheet header. */
function AssigneeControl({ requestId, assignee }: { requestId: number; assignee: Assignee | null }) {
  const { user } = useAuth()
  const staff = useStaff()
  const assign = useAssignRequest()
  const set = (userId: number | null) => assign.mutate({ id: requestId, userId })
  const assigneeItems = [{ value: null, label: 'Sin asignar' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]
  return (
    <div className="space-y-2 rounded-xl border bg-card/80 p-3 shadow-xs/5" role="group" aria-label="Responsable">
      <div className="flex flex-wrap items-center gap-2">
        <AssigneeAvatar assignee={assignee} size="md" />
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Responsable</span>
        <span className={assignee ? 'text-sm font-semibold text-foreground' : 'text-sm text-muted-foreground'}>{assigneeLabel(assignee)}</span>
        <span className="ml-auto flex items-center gap-1">
          {canTake(assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={assign.isPending} onClick={() => set(user.id)}>Tomar</Button>}
          {assignee && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => set(null)}>Quitar</Button>}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="assignee-select" className="shrink-0 text-xs text-muted-foreground">Asignar a</Label>
        <Select value={assignee ? String(assignee.id) : null} items={assigneeItems} disabled={assign.isPending || !staff.data}
          onValueChange={(value) => set(value ? Number(value) : null)}>
          <SelectTrigger id="assignee-select" size="sm" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
          <SelectPopup>
            {assigneeItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
          </SelectPopup>
        </Select>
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

/** Request detail with the staff actions: assign, mark done, observe with a reason, reopen, add notes. */
export function RequestSheet({ requestId, onClose, startObserving = false }: {
  requestId: number | null; onClose: () => void
  /** Open with the observation form already shown (a card dropped on «Observada»). */
  startObserving?: boolean
}) {
  const detail = useRequestDetail(requestId)
  const handle = useHandleRequest()
  const receipt = useDownloadRequestReceipt()
  const [observing, setObserving] = useState(startObserving)
  const [reason, setReason] = useState<ObservationReason | ''>('')
  const [message, setMessage] = useState('')
  const data = detail.data
  const planReview = planReviewNotice(data?.snapshot.plans?.semester)
  const blockReason = completeBlockReason(data?.migration)
  const paymentReason = paymentBlockReason(data?.payment)
  const scheduleReason = data && data.unscheduled_count > 0 ? `Asigná grupo a las ${data.unscheduled_count} materia(s) de recursado o pendientes` : null
  const regularizado = data ? regularizadoBadge(data.migration) : null
  const band = STATUS_BAND[data?.status ?? 'anulada']
  const BandIcon = band.icon

  const act = (action: 'complete' | 'observe' | 'reopen') => {
    if (requestId === null) return
    handle.mutate(
      { id: requestId, action, reason: reason || undefined, message: message.trim() },
      { onSuccess: () => { setObserving(false); setMessage(''); setReason('') } },
    )
  }

  const footerReason = data && data.status === 'pendiente' && !observing ? (blockReason ?? paymentReason ?? scheduleReason) : null
  const observeReason = observing ? observationBlockReason(reason, message) : null

  return (
    <Sheet open={requestId !== null} onOpenChange={(open) => { if (!open) { setObserving(false); onClose() } }}>
      <SheetPopup className="sm:max-w-2xl lg:max-w-3xl">
        <SheetHeader data-status={data?.status} className={cn('relative shrink-0 gap-3 border-b bg-linear-to-br pt-7 max-sm:max-h-[48dvh] max-sm:overflow-y-auto', band.header)}>
          <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1.5', band.strip)} />
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {data && (
              <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', band.pill)}>
                <BandIcon aria-hidden className="size-3.5" />{requestStatus(data.status).label}
              </span>
            )}
            {data && <span className="rounded-md border bg-card/80 px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{data.id}</span>}
            {data?.student.is_foreign && <Badge variant="warning">Extranjero</Badge>}
            {regularizado && <Badge variant={regularizado.variant}>{regularizado.label}</Badge>}
            {planReview && <Badge variant="warning">Plan diferenciado: revisar</Badge>}
          </div>
          <SheetTitle className="text-2xl font-extrabold leading-tight tracking-tight">{data ? data.student.full_name : 'Solicitud de rematrícula'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {data && <>{data.student.document_number} · {data.term_code} · semestre {data.target_semester}</>}
          </SheetDescription>
          {data && (
            <ul aria-label="Datos clave" className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
              <StatChip icon={GraduationCap} label="Semestre" value={`${data.target_semester}.º`} tone="info" />
              <StatChip icon={Users} label="Grupo principal" value={groupCodeShift(data.main_group)} tone="cyan" />
              <StatChip icon={Layers} label="Plan" value={data.snapshot.plans?.semester.label ?? data.snapshot.scholarship.label} tone="primary" />
              <StatChip icon={CreditCard} label="Pago" value={paymentBadge(data.payment.status).label} tone={paymentTone(data.payment.status)} />
              {regularizado && <StatChip icon={Globe} label="Migración" value={regularizado.label} tone="violet" />}
            </ul>
          )}
          {data && <AssigneeControl requestId={data.id} assignee={data.assignee} />}
        </SheetHeader>
        <SheetPanel className="space-y-5 bg-muted/30">
          {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar la solicitud.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando solicitud…</p>}
          {data && (
            <>
              {data.status === 'observada' && (
                <Alert variant="error">
                  <AlertTitle>Observada: {data.observation_label}</AlertTitle>
                  <AlertDescription>{data.observation_message}</AlertDescription>
                </Alert>
              )}
              {planReview && (
                <Alert variant="warning" role="alert">
                  <AlertTitle>{planReview.title}</AlertTitle>
                  {planReview.reason && <AlertDescription>{planReview.reason}. El sistema lo aplicó automáticamente.</AlertDescription>}
                </Alert>
              )}
              <Section title="Pago" icon={CreditCard} tone={paymentTone(data.payment.status)}>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={paymentBadge(data.payment.status).variant}>{paymentBadge(data.payment.status).label}</Badge>
                  <span className="text-xs text-muted-foreground">{lastImportLabel(data.payment.last_import_at)}</span>
                </p>
                {data.payment.reasons.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-sm">{data.payment.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                )}
                {data.payment.status === 'sin_configurar' && paymentReason && (
                  <Alert variant="warning"><AlertDescription>{paymentReason}.</AlertDescription></Alert>
                )}
                {data.payment.manual_review.length > 0 && (
                  <Alert variant="warning"><AlertDescription>{manualReviewText(data.payment.manual_review)}. No cuentan como pago ni bloquean.</AlertDescription></Alert>
                )}
              </Section>
              {data.migration.applies && (
                <Section title="Documentos migratorios" icon={IdCard} tone="violet">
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
                      <AlertDescription>{blockReason}. Registralos desde el detalle del estudiante antes de marcarla como realizada.</AlertDescription>
                    </Alert>
                  )}
                  <SubmissionReview studentId={data.student.id} />
                </Section>
              )}
              <Section title="Materias y grupos" icon={BookOpen} tone="info">
                <ul className="divide-y overflow-hidden rounded-lg border text-sm">
                  <li className="flex justify-between gap-3 bg-info/6 px-3 py-2.5 dark:bg-info/12">
                    <span className="font-medium">Semestre {data.target_semester} (materias del semestre)</span>
                    <span className="font-bold text-info-foreground">{data.main_group.code} · {data.main_group.shift}</span>
                  </li>
                </ul>
                {data.items.some((item) => item.kind === 'recursado') && (
                  <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />Verificá en caja el pago de las materias de recursado antes de marcarla como realizada.</p>
                )}
                <RecursadoScheduling request={data} />
              </Section>
              <Section title="Grupos del semestre" icon={Users} tone="cyan">
                <SemesterGroups request={data} />
              </Section>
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
                <Button variant="outline" size="sm" disabled={receipt.isPending} onClick={() => receipt.mutate(data.id)}>
                  <Download aria-hidden="true" />Descargar comprobante (PDF)
                </Button>
                {receipt.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo descargar el comprobante.</AlertTitle></Alert>}
              </Section>
              <Section title="Contacto" icon={Phone} tone="cyan">
                <p className="text-sm">{data.student.phone ?? 'Sin celular'} · {data.student.personal_email ?? data.student.academic_email ?? 'Sin correo'}</p>
              </Section>
              <HistorySection requestId={data.id} />
              {observing && (
                <Section title="Observar solicitud" icon={FileCheck2} tone="destructive">
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="observation-reason">Motivo</Label>
                      <Select value={reason || null} items={OBSERVATION_REASONS} onValueChange={(value) => setReason((value ?? '') as ObservationReason | '')}>
                        <SelectTrigger id="observation-reason"><SelectValue placeholder="Elegí el motivo" /></SelectTrigger>
                        <SelectPopup>
                          {OBSERVATION_REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                        </SelectPopup>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="observation-message">Mensaje para el estudiante</Label>
                      <Textarea id="observation-message" value={message} onChange={(event) => setMessage(event.target.value)}
                        placeholder="Ej: Presentá en Registro tu carnet de extranjero vigente." />
                    </div>
                  </div>
                </Section>
              )}
              {handle.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(handle.error, 'No se pudo actualizar la solicitud.')}</AlertTitle></Alert>}
            </>
          )}
        </SheetPanel>
        {data && (
          <SheetFooter className="sm:flex-wrap sm:items-center">
            {footerReason && (
              <p id="complete-block-reason" role="status" className="flex items-start gap-1.5 text-sm text-warning-foreground sm:mr-auto sm:max-w-md">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" />{footerReason}
              </p>
            )}
            <DisabledReason id="observe-block-reason" className="sm:mr-auto sm:max-w-md">{observeReason}</DisabledReason>
            {observing ? (
              <>
                <Button variant="outline" onClick={() => setObserving(false)}>Cancelar</Button>
                <Button disabled={handle.isPending || !observationReady(reason, message)} aria-describedby={observing ? 'observe-block-reason' : undefined} onClick={() => act('observe')}>Enviar observación</Button>
              </>
            ) : data.status === 'pendiente' ? (
              <>
                <Button variant="outline" onClick={() => { setReason(''); setObserving(true) }}>Observar</Button>
                <Button
                  disabled={handle.isPending || blockReason !== null || paymentReason !== null || scheduleReason !== null}
                  aria-describedby={footerReason ? 'complete-block-reason' : undefined}
                  onClick={() => act('complete')}
                >
                  Marcar como realizada
                </Button>
              </>
            ) : (
              <Button variant="outline" disabled={handle.isPending} onClick={() => act('reopen')}>Reabrir como pendiente</Button>
            )}
          </SheetFooter>
        )}
      </SheetPopup>
    </Sheet>
  )
}
