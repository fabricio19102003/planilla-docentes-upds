import { Download } from 'lucide-react'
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
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { completeBlockReason, documentBadge, formatExpiry, regularizadoBadge } from '@/lib/migrationDocumentsState'
import {
  OBSERVATION_REASONS, formatBs, formatImportTime, lastImportLabel, manualReviewText, paymentBadge, paymentBlockReason, requestStatus,
  type Assignee, type ObservationReason,
} from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** The detail endpoint also returns the migration status of the student. */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  )
}

/** Who is responsible for the ticket: take it, hand it to a colleague or free it. */
function AssigneeControl({ requestId, assignee }: { requestId: number; assignee: Assignee | null }) {
  const { user } = useAuth()
  const staff = useStaff()
  const assign = useAssignRequest()
  const set = (userId: number | null) => assign.mutate({ id: requestId, userId })
  return (
    <Section title="Responsable">
      <div className="flex flex-wrap items-center gap-2">
        <span className={assignee ? 'text-sm font-medium text-foreground' : 'text-sm text-muted-foreground'}>{assigneeLabel(assignee)}</span>
        {canTake(assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={assign.isPending} onClick={() => set(user.id)}>Tomar</Button>}
        {assignee && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => set(null)}>Quitar</Button>}
      </div>
      <div>
        <Label htmlFor="assignee-select">Asignar a</Label>
        <select id="assignee-select" className={selectClass} value={assignee?.id ?? ''} disabled={assign.isPending || !staff.data}
          onChange={(event) => set(event.target.value ? Number(event.target.value) : null)}>
          <option value="">Sin asignar</option>
          {staff.data?.map((member) => <option key={member.id} value={member.id}>{member.full_name}</option>)}
        </select>
      </div>
      {assign.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo cambiar el responsable.')}</AlertTitle></Alert>}
    </Section>
  )
}

/** Chronological history of the request with the internal note composer; notes never reach the student. */
function HistorySection({ requestId }: { requestId: number }) {
  const events = useRequestEvents(requestId)
  const addNote = useAddNote()
  const [note, setNote] = useState('')
  const text = note.trim()
  return (
    <Section title="Historial y notas internas">
      {events.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(events.error, 'No se pudo cargar el historial.')}</AlertTitle></Alert>}
      {!events.data && !events.isError && <p role="status" className="text-sm text-muted-foreground">Cargando historial…</p>}
      {events.data && (
        <ol className="space-y-3 border-l pl-4" aria-label="Historial">
          {events.data.map((event) => (
            <li key={event.id} className="relative text-sm">
              <span aria-hidden="true" className={`absolute -left-[21px] top-1.5 size-2 rounded-full ${event.kind === 'note' ? 'bg-info' : 'bg-muted-foreground'}`} />
              <p className="font-medium text-foreground">{eventTitle(event)}</p>
              <p className="text-xs text-muted-foreground">{formatImportTime(event.created_at)}</p>
              {event.message && <p className={`mt-1 whitespace-pre-wrap rounded-md px-2 py-1 ${event.kind === 'note' ? 'bg-info/8' : 'bg-muted/60'}`}>{event.message}</p>}
            </li>
          ))}
        </ol>
      )}
      <form
        className="space-y-2"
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
  const [reason, setReason] = useState<ObservationReason>('documentos_migracion')
  const [message, setMessage] = useState('')
  const data = detail.data
  const blockReason = completeBlockReason(data?.migration)
  const paymentReason = paymentBlockReason(data?.payment)
  const regularizado = data ? regularizadoBadge(data.migration) : null

  const act = (action: 'complete' | 'observe' | 'reopen') => {
    if (requestId === null) return
    handle.mutate(
      { id: requestId, action, reason, message: message.trim() },
      { onSuccess: () => { setObserving(false); setMessage('') } },
    )
  }

  return (
    <Sheet open={requestId !== null} onOpenChange={(open) => { if (!open) { setObserving(false); onClose() } }}>
      <SheetPopup className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{data ? data.student.full_name : 'Solicitud de rematrícula'}</SheetTitle>
          <SheetDescription>
            {data && (
              <span className="flex flex-wrap items-center gap-2">
                {data.student.document_number} · {data.term_code} · semestre {data.target_semester}
                <Badge variant={requestStatus(data.status).variant}>{requestStatus(data.status).label}</Badge>
                {data.student.is_foreign && <Badge variant="warning">Extranjero</Badge>}
                {regularizado && <Badge variant={regularizado.variant}>{regularizado.label}</Badge>}
              </span>
            )}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-5">
          {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar la solicitud.')}</AlertTitle></Alert>}
          {!data && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando solicitud…</p>}
          {data && (
            <>
              {data.migration.applies && (
                <Section title="Documentos migratorios">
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
                </Section>
              )}
              <Section title="Pagos">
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
              {data.status === 'observada' && (
                <Alert variant="error">
                  <AlertTitle>Observada: {data.observation_label}</AlertTitle>
                  <AlertDescription>{data.observation_message}</AlertDescription>
                </Alert>
              )}
              <Section title="Grupos elegidos">
                <ul className="divide-y rounded-lg border text-sm">
                  <li className="flex justify-between gap-3 px-3 py-2">
                    <span>Semestre {data.target_semester} (materias del semestre)</span>
                    <span className="font-medium">{data.main_group.code} · {data.main_group.shift}</span>
                  </li>
                  {data.items.map((item) => (
                    <li key={item.subject_code} className="flex justify-between gap-3 px-3 py-2">
                      <span>
                        {item.subject_name} <span className="text-xs text-muted-foreground">{item.subject_code} · sem. {item.semester}</span>
                        <Badge variant={item.kind === 'recursado' ? 'error' : 'info'} size="sm" className="ml-2">
                          {item.kind === 'recursado' ? 'Recursado' : 'Pendiente'}
                        </Badge>
                      </span>
                      <span className="shrink-0 font-medium">{item.group.code} · {item.group.shift}</span>
                    </li>
                  ))}
                </ul>
                {data.items.some((item) => item.kind === 'recursado') && (
                  <p className="text-xs text-muted-foreground">Verificá en caja el pago de las materias de recursado antes de marcarla como realizada.</p>
                )}
              </Section>
              <Section title="Beca y montos (informativo)">
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <dt className="text-muted-foreground">Categoría</dt><dd>{data.snapshot.scholarship.label}</dd>
                  <dt className="text-muted-foreground">Promedio último período</dt><dd>{data.snapshot.scholarship.average ?? '—'}</dd>
                  <dt className="text-muted-foreground">Cuota</dt><dd>{formatBs(data.snapshot.scholarship.cuota)} × {data.snapshot.scholarship.cuotas}</dd>
                  <dt className="text-muted-foreground">Recursado</dt>
                  <dd>{data.snapshot.recursado_fee.subjects} materia(s) · {formatBs(data.snapshot.recursado_fee.total)}</dd>
                </dl>
                <Button variant="outline" size="sm" disabled={receipt.isPending} onClick={() => receipt.mutate(data.id)}>
                  <Download aria-hidden="true" />Descargar comprobante (PDF)
                </Button>
                {receipt.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo descargar el comprobante.</AlertTitle></Alert>}
              </Section>
              <AssigneeControl requestId={data.id} assignee={data.assignee} />
              <Section title="Contacto">
                <p className="text-sm">{data.student.phone ?? 'Sin celular'} · {data.student.personal_email ?? data.student.academic_email ?? 'Sin correo'}</p>
              </Section>
              <HistorySection requestId={data.id} />
              {observing && (
                <Section title="Observar solicitud">
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="observation-reason">Motivo</Label>
                      <select id="observation-reason" className={selectClass} value={reason} onChange={(event) => setReason(event.target.value as ObservationReason)}>
                        {OBSERVATION_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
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
          <SheetFooter>
            {observing ? (
              <>
                <Button variant="outline" onClick={() => setObserving(false)}>Cancelar</Button>
                <Button disabled={handle.isPending || message.trim().length < 5} onClick={() => act('observe')}>Enviar observación</Button>
              </>
            ) : data.status === 'pendiente' ? (
              <>
                <Button variant="outline" onClick={() => setObserving(true)}>Observar</Button>
                <Button disabled={handle.isPending || blockReason !== null || paymentReason !== null} title={blockReason ?? paymentReason ?? undefined} onClick={() => act('complete')}>Marcar como realizada</Button>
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
