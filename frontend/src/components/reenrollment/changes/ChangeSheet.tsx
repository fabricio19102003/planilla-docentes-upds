import { Ban, CircleCheck, FileText, History, Keyboard, Scale, Wallet } from 'lucide-react'
import { useState } from 'react'

import { useAddChangeNote, useAssignChange, useChange, useCompleteChange, useRejectChange } from '@/api/hooks/useEnrollmentChanges'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { SaadsSteps } from '@/components/reenrollment/SaadsPlan'
import { AssigneeControl, NoteForm, SectionCard, SectionHeader } from '@/components/reenrollment/TicketParts'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Sheet, SheetDescription, SheetFooter, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { CHANGE_REASON_MAX, CHANGE_REASON_MIN, groupMoves, removedSubjects } from '@/lib/enrollmentChanges'
import { CHANGE_STATUS, changeEventTitle, completeChangeSummary, staffStillPaid, type ChangeDetail } from '@/lib/enrollmentChangeStaff'
import { amountOutcome } from '@/lib/financialTickets'
import { formatBs, formatImportTime, type SheetTone } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

import { ChangeKindBadge } from './ChangeBoard'

function Section({ title, icon, tone = 'neutral', children }: {
  title: string; icon: React.ComponentProps<typeof SectionHeader>['icon']; tone?: SheetTone; children: React.ReactNode
}) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border bg-card shadow-xs/5">
      <SectionHeader icon={icon} title={title} tone={tone} />
      <SectionCard>{children}</SectionCard>
    </section>
  )
}

/** One side of the comparison: the groups that move, or the subjects with the withdrawn ones struck through. */
function Side({ title, change, side }: { title: string; change: ChangeDetail; side: 'before' | 'after' }) {
  const removed = new Set(removedSubjects(change).map((subject) => subject.code))
  const subjects = change[side].subjects ?? []
  return (
    <div role="group" aria-label={title} className={cn('min-w-0 rounded-lg border px-3 py-2', side === 'after' && 'border-primary/40 bg-primary/5')}>
      <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h4>
      <ul className="mt-1.5 space-y-1.5 text-sm">
        {change.kind === 'cambio_grupo' && groupMoves(change).map((move) => (
          <li key={move.name ?? 'main'} className="wrap-anywhere">
            <span className="block text-xs text-muted-foreground">{move.name ?? 'Grupo principal'}</span>
            <span className="text-base font-bold text-foreground">{(side === 'before' ? move.from : move.to) ?? 'Por asignar'}</span>
          </li>
        ))}
        {change.kind === 'retiro_materia' && subjects.map((subject) => (
          <li key={subject.code} className="wrap-anywhere">
            <span className={cn('font-medium text-foreground', side === 'before' && removed.has(subject.code) && 'text-destructive-foreground line-through')}>{subject.name}</span>
            <span className="block text-xs text-muted-foreground">{subject.code}{side === 'before' && removed.has(subject.code) ? ' · Se retira' : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Events({ change }: { change: ChangeDetail }) {
  const addNote = useAddChangeNote()
  return (
    <Section title="Historial y notas internas" icon={History}>
      <ol className="space-y-3" aria-label="Historial">
        {change.events.map((event) => (
          <li key={event.id} className="text-sm">
            <p className="font-medium text-foreground">{changeEventTitle(event)}</p>
            <p className="text-xs text-muted-foreground">{formatImportTime(event.created_at)}</p>
            {event.message && <p className={cn('mt-1 whitespace-pre-wrap rounded-md border px-2.5 py-1.5 wrap-anywhere', event.kind === 'note' ? 'border-info/30 bg-info/8' : 'bg-muted/60')}>{event.message}</p>}
          </li>
        ))}
      </ol>
      <NoteForm id="change-note" pending={addNote.isPending} error={addNote.error}
        onAdd={(message, done) => addNote.mutate({ id: change.id, message }, { onSuccess: done })} />
    </Section>
  )
}

function Body({ change, startRejecting, onOpenRequest }: { change: ChangeDetail; startRejecting: boolean; onOpenRequest: (id: number) => void }) {
  const assign = useAssignChange()
  const complete = useCompleteChange()
  const reject = useRejectChange()
  const taken = useTakenFrom()
  const [rejecting, setRejecting] = useState(startRejecting)
  const [confirming, setConfirming] = useState(false)
  const [saadsDone, setSaadsDone] = useState(false)
  const [reason, setReason] = useState('')
  const pending = change.status === 'pendiente'
  const blocked = change.blocks.length > 0 ? 'No se puede completar: revisa lo que lo impide.' : null
  const short = reason.trim().length < CHANGE_REASON_MIN
  const failed = complete.error ?? reject.error
  return (
    <>
      <SheetHeader className="shrink-0 gap-2 border-b max-sm:max-h-[48dvh] max-sm:overflow-y-auto">
        <div className="flex flex-wrap items-center gap-2 pr-10">
          <Badge variant={CHANGE_STATUS[change.status].variant}>{CHANGE_STATUS[change.status].label}</Badge>
          <ChangeKindBadge kind={change.kind} />
          <span className="rounded-md border px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{change.id}</span>
        </div>
        <SheetTitle className="text-xl font-extrabold leading-tight">{change.student.full_name}</SheetTitle>
        <SheetDescription className="font-medium text-foreground/75">{change.student.document_number}</SheetDescription>
        <div>
          <Button type="button" size="xs" variant="outline" onClick={() => onOpenRequest(change.request_id)}>Ver solicitud #{change.request_id}</Button>
        </div>
        <AssigneeControl selectId="change-assignee" assignee={change.assignee} pending={assign.isPending} error={assign.error}
          onAssign={(userId) => assign.mutate({ id: change.id, userId })} />
      </SheetHeader>
      <SheetPanel className="space-y-4 bg-muted/30">
        {pending && change.blocks.length > 0 && (
          <Alert variant="warning" role="alert">
            <AlertTitle>No se puede completar ahora</AlertTitle>
            <AlertDescription><ul className="list-disc pl-4">{change.blocks.map((block) => <li key={block}>{block}</li>)}</ul></AlertDescription>
          </Alert>
        )}
        {!pending && (
          <Alert variant={change.status === 'realizado' ? 'success' : change.status === 'rechazado' ? 'error' : 'info'}>
            <AlertTitle>{CHANGE_STATUS[change.status].label}{change.resolved_at && ` · ${formatImportTime(change.resolved_at)}`}</AlertTitle>
            {change.resolution_reason && <AlertDescription className="whitespace-pre-wrap">{change.resolution_reason}</AlertDescription>}
          </Alert>
        )}
        <Section title="Antes y después" icon={Scale} tone="info">
          <div className="grid grid-cols-2 gap-2">
            <Side title="Antes" change={change} side="before" />
            <Side title="Después" change={change} side="after" />
          </div>
          {change.after.still_paid && (
            <Alert variant="info" role="note" className="mt-2"><AlertTitle>{staffStillPaid(change.after.still_paid)}</AlertTitle></Alert>
          )}
        </Section>
        {pending && (
          <Section title="Qué escribir en el SAADS" icon={Keyboard} tone="cyan">
            <SaadsSteps changeId={change.id} />
          </Section>
        )}
        {change.amounts && (
          <Section title="Montos" icon={Wallet} tone="primary">
            <dl className="grid grid-cols-3 gap-2 text-sm">
              {([['Antes', change.amounts.before], ['Después', change.amounts.after], ['Pagado', change.amounts.paid]] as const).map(([label, amount]) => (
                <div key={label}>
                  <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
                  <dd className="font-bold tabular-nums text-foreground">{formatBs(amount)}</dd>
                </div>
              ))}
            </dl>
            {change.under_review && <p className="text-xs font-semibold text-warning-foreground">El ticket «Ajuste por cambio» sigue abierto en Tickets financieros.</p>}
            {amountOutcome(change.applied_amount) && <p className="text-sm font-semibold text-foreground">{amountOutcome(change.applied_amount)}</p>}
            {pending && change.amounts.before !== change.amounts.after && (
              <p className="text-xs text-muted-foreground">Al completarlo se abre un ticket «Ajuste por cambio» para decidir qué monto vale.</p>
            )}
          </Section>
        )}
        <Section title="Motivo y quién lo pidió" icon={FileText} tone="violet">
          <p className="whitespace-pre-wrap text-sm wrap-anywhere">{change.reason}</p>
          <p className="text-xs text-muted-foreground">
            {change.created_by_staff ? 'Lo creó Registro para el estudiante' : 'Lo pidió el estudiante'} · {formatImportTime(change.created_at)}
          </p>
        </Section>
        <Events change={change} />
        {rejecting && pending && (
          <Section title="Rechazar el cambio" icon={Ban} tone="destructive">
            <form id="change-reject" className="space-y-1.5" onSubmit={(event) => {
              event.preventDefault()
              if (!short) reject.mutate({ id: change.id, reason: reason.trim() }, { onSuccess: () => { taken.tell(change.assignee); setRejecting(false) } })
            }}>
              <Label htmlFor="change-reject-reason">Motivo del rechazo</Label>
              {/* Focus lands here when the sheet was opened by a drop on «Rechazado». */}
              <Textarea id="change-reject-reason" autoFocus value={reason} maxLength={CHANGE_REASON_MAX} aria-describedby="change-reject-hint"
                onChange={(event) => { reject.reset(); setReason(event.target.value) }} />
              <p id="change-reject-hint" className="text-xs text-muted-foreground">El estudiante lo lee. Entre {CHANGE_REASON_MIN} y {CHANGE_REASON_MAX} caracteres.</p>
            </form>
          </Section>
        )}
        {failed && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(failed, 'No se pudo resolver el cambio.')}</AlertTitle></Alert>}
      </SheetPanel>
      {pending && (
        <SheetFooter className="sm:flex-wrap sm:items-center">
          <DisabledReason id="change-block-reason" className="sm:mr-auto sm:max-w-md">{rejecting ? null : blocked}</DisabledReason>
          {rejecting ? (
            <>
              <Button type="button" variant="outline" onClick={() => setRejecting(false)}>Volver</Button>
              <Button type="submit" form="change-reject" variant="destructive" disabled={short} loading={reject.isPending}>Rechazar cambio</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="destructive-outline" onClick={() => { complete.reset(); setRejecting(true) }}>Rechazar</Button>
              <Button type="button" disabled={blocked !== null} aria-describedby={blocked ? 'change-block-reason' : undefined}
                onClick={() => { complete.reset(); setSaadsDone(false); setConfirming(true) }}>
                <CircleCheck aria-hidden="true" />Marcar como realizado
              </Button>
            </>
          )}
        </SheetFooter>
      )}
      <ConfirmAlertDialog
        summary={confirming ? completeChangeSummary(change, saadsDone) : null}
        pending={complete.isPending}
        onConfirm={() => complete.mutate(change.id, { onSuccess: () => taken.tell(change.assignee), onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      >
        <label className="flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm font-medium text-foreground">
          <Checkbox checked={saadsDone} onCheckedChange={(on) => setSaadsDone(Boolean(on))} />
          Ya hice este cambio en el SAADS antiguo
        </label>
      </ConfirmAlertDialog>
    </>
  )
}

/** A change of a completed request: what moves, who asked, what blocks it, and Registro's decision. */
export function ChangeSheet({ changeId, startRejecting, onClose, onOpenRequest }: {
  changeId: number | null
  /** Open with the refusal form shown (a card dropped on «Rechazado»). */
  startRejecting: boolean
  onClose: () => void
  onOpenRequest: (id: number) => void
}) {
  const detail = useChange(changeId)
  return (
    <Sheet open={changeId !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetPopup className="sm:max-w-2xl">
        {detail.data ? <Body key={detail.data.id} change={detail.data} startRejecting={startRejecting} onOpenRequest={onOpenRequest} /> : (
          <>
            <SheetHeader className="shrink-0 border-b">
              <SheetTitle className="text-xl font-extrabold leading-tight">Cambio de rematrícula</SheetTitle>
              <SheetDescription>{detail.isError ? 'No se pudo abrir.' : 'Cargando el cambio…'}</SheetDescription>
            </SheetHeader>
            <SheetPanel>
              {detail.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar el cambio.')}</AlertTitle></Alert>}
              {!detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando el cambio…</p>}
            </SheetPanel>
          </>
        )}
      </SheetPopup>
    </Sheet>
  )
}
