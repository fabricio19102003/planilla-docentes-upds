import { Check, Info, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { EffectiveBadge } from '@/components/migration-documents/ReviewBadges'
import { formatExpiry } from '@/lib/migrationDocumentsState'
import {
  ALTERNATIVE_SHORT,
  CHECKLIST,
  REJECTION_TEMPLATES,
  addMonths,
  approvalEffect,
  boliviaDate,
  decisionProblem,
  expiryProblem,
  expiryText,
  initials,
  requestBadge,
  resolveExpiry,
  semesterLabel,
  type DecisionMode,
  type ExpiryChoice,
  type ReviewQueueItem,
} from '@/lib/migrationReviewQueue'
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH, submissionBadge } from '@/lib/migrationSubmissions'
import { paymentBadge } from '@/lib/reenrollmentState'
import { cn } from '@/lib/utils'

export interface DecisionPanelProps {
  item: ReviewQueueItem
  mode: DecisionMode | null
  onModeChange: (mode: DecisionMode) => void
  expiry: ExpiryChoice | null
  onExpiryChange: (expiry: ExpiryChoice | null) => void
  reason: string
  onReasonChange: (reason: string) => void
  checks: boolean[]
  onCheck: (index: number, checked: boolean) => void
  today: string
  /** The preview did not load or still has to be opened: approving is blocked, rejecting is not. */
  previewBlocked: boolean
  previewHint: string | null
  pending: boolean
  error: string | null
  nextName: string | null
  onSubmit: () => void
  onSkip: () => void
  className?: string
}

function Chip({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className="min-h-9 cursor-pointer rounded-full border border-input bg-card px-3 text-xs font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-tone-primary-foreground motion-reduce:transition-none sm:min-h-7"
    >
      {children}
    </button>
  )
}

function ContextList({ item }: { item: ReviewQueueItem }) {
  const request = requestBadge(item.reenrollment)
  const payment = paymentBadge(item.payment.status) ?? { label: item.payment.status, variant: 'outline' as const }
  const rows: [string, ReactNode][] = [
    ['Carrera', `${item.student.career ?? 'Sin carrera'} · ${semesterLabel(item.student.semester)}`],
    ['Rematrícula', <Badge key="request" variant={request.variant}>{request.label}</Badge>],
    ['Pagos', <Badge key="payment" variant={payment.variant}>{payment.label}</Badge>],
    ['Tipo elegido', ALTERNATIVE_SHORT[item.alternative]],
  ]
  return (
    <ul aria-label="Contexto del estudiante" className="m-0 list-none rounded-lg border p-0 text-[0.8125rem]">
      {rows.map(([label, value]) => (
        <li key={label} className="flex flex-wrap items-center justify-between gap-2 border-t px-2.5 py-1.5 first:border-t-0">
          <span className="text-muted-foreground">{label}</span>
          <span className="text-right">{value}</span>
        </li>
      ))}
    </ul>
  )
}

function PreviousSubmissions({ item }: { item: ReviewQueueItem }) {
  if (item.previous_submissions.length === 0) return null
  return (
    <section aria-labelledby="previous-heading" className="grid gap-1.5">
      <h4 id="previous-heading" className="text-sm font-semibold">Envíos anteriores</h4>
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {item.previous_submissions.map((previous) => (
          <li key={previous.id} className="grid gap-0.5 rounded-lg border px-2.5 py-1.5 text-xs">
            <span className="flex flex-wrap items-center gap-2">
              <Badge variant={submissionBadge(previous.status).variant}>{submissionBadge(previous.status).label}</Badge>
              <span className="text-muted-foreground">{boliviaDate(previous.created_at)}</span>
            </span>
            {previous.rejection_reason && <span className="text-muted-foreground">{previous.rejection_reason}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Result({ item, today }: { item: ReviewQueueItem; today: string }) {
  const reviewed = item.reviewed_at ? boliviaDate(item.reviewed_at) : null
  if (item.status === 'rechazado') {
    return (
      <div className="grid gap-1.5 rounded-lg border border-destructive/32 bg-destructive/4 p-2.5 text-[0.8125rem]">
        <span><EffectiveBadge status="rechazado" /></span>
        <p className="m-0"><b>Motivo enviado al estudiante</b>{reviewed && ` · ${reviewed}`}{item.reviewed_by_name && ` · ${item.reviewed_by_name}`}</p>
        <p className="m-0">{item.rejection_reason}</p>
        <p className="m-0 text-xs text-muted-foreground">La decisión no se puede cambiar; el estudiante debe subir un documento nuevo.</p>
      </div>
    )
  }
  const expired = item.effective_status === 'vencido'
  const soon = item.effective_status === 'por_vencer'
  return (
    <div className={cn('grid gap-1.5 rounded-lg border p-2.5 text-[0.8125rem]', expired ? 'border-destructive/32 bg-destructive/4' : 'border-success/32 bg-success/4')}>
      <span><EffectiveBadge status={item.effective_status} /></span>
      <p className="m-0">
        <b>Aprobado{reviewed ? ` el ${reviewed}` : ''}</b>{item.reviewed_by_name && ` por ${item.reviewed_by_name}`}
        {item.expires_on ? ` · vencimiento ${formatExpiry(item.expires_on)}` : ' · sin vencimiento'}
      </p>
      {expired && <p className="m-0">{expiryText(item.expires_on, today)}: el estudiante ya no queda regularizado con este documento y no puede enviar ni completar su rematrícula hasta subir uno vigente.</p>}
      {soon && <p className="m-0">{expiryText(item.expires_on, today)}. Conviene avisar al estudiante para que suba el documento renovado.</p>}
      {!expired && !soon && <p className="m-0 text-xs text-muted-foreground">Documento vigente. Nada que hacer.</p>}
    </div>
  )
}

function ApproveForm({ item, expiry, onExpiryChange, today, dateRef }: Pick<DecisionPanelProps, 'item' | 'expiry' | 'onExpiryChange' | 'today'> & { dateRef: RefObject<HTMLInputElement | null> }) {
  const sixMonths = addMonths(today, 6)
  const oneYear = addMonths(today, 12)
  const problem = expiry?.kind === 'date' ? expiryProblem(expiry, today) : null
  const dateValue = expiry && expiry.kind !== 'none' ? resolveExpiry(expiry, today) ?? '' : ''
  return (
    <>
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-semibold">Vencimiento</legend>
        <div role="group" aria-label="Atajos de vencimiento" className="mb-2 flex flex-wrap gap-1.5">
          <Chip pressed={expiry?.kind === 'none'} onClick={() => onExpiryChange({ kind: 'none' })}>Sin vencimiento</Chip>
          <Chip pressed={expiry?.kind === 'months' && expiry.months === 6} onClick={() => onExpiryChange({ kind: 'months', months: 6 })}>6 meses · {formatExpiry(sixMonths)}</Chip>
          <Chip pressed={expiry?.kind === 'months' && expiry.months === 12} onClick={() => onExpiryChange({ kind: 'months', months: 12 })}>1 año · {formatExpiry(oneYear)}</Chip>
        </div>
        <label htmlFor="expiry-date" className="mb-1 block text-sm font-medium">Fecha de vencimiento del documento</label>
        <Input
          id="expiry-date"
          ref={dateRef}
          type="date"
          min={today}
          value={dateValue}
          aria-invalid={problem !== null}
          aria-describedby="expiry-hint expiry-error"
          onChange={(event) => onExpiryChange(event.target.value ? { kind: 'date', date: event.target.value } : null)}
        />
        <p id="expiry-hint" className="mt-1 text-xs text-muted-foreground">Copia la fecha impresa en el documento. Debe elegirse una opción: aprobar sin vencimiento es una decisión explícita.</p>
        <p id="expiry-error" role="alert" hidden={problem === null} className="mt-1 flex items-start gap-1 text-xs text-destructive-foreground">{problem && <><TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />{problem}</>}</p>
      </fieldset>
      <Effect item={item} mode="approve" />
    </>
  )
}

function Effect({ item, mode }: { item: ReviewQueueItem; mode: DecisionMode }) {
  return (
    <p aria-live="polite" className="m-0 flex items-start gap-2 rounded-lg border border-info/28 bg-info/8 p-2.5 text-[0.8125rem]">
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info-foreground" />
      <span>{approvalEffect(item, mode)} <b>No se puede deshacer desde esta pantalla.</b></span>
    </p>
  )
}

function RejectForm({ item, reason, onReasonChange, reasonRef }: Pick<DecisionPanelProps, 'item' | 'reason' | 'onReasonChange'> & { reasonRef: RefObject<HTMLTextAreaElement | null> }) {
  const length = reason.trim().length
  const problem = reason !== '' && (length < MIN_REASON_LENGTH || length > MAX_REASON_LENGTH)
  return (
    <>
      <fieldset className="m-0 min-w-0 border-0 p-0">
        <legend className="mb-1.5 p-0 text-sm font-semibold">Motivo del rechazo</legend>
        <div role="group" aria-label="Plantillas de motivo" className="mb-2 flex flex-wrap gap-1.5">
          {REJECTION_TEMPLATES.map((template) => (
            <Chip key={template.id} pressed={false} onClick={() => { onReasonChange(template.text); reasonRef.current?.focus() }}>{template.label}</Chip>
          ))}
        </div>
        <label htmlFor="rejection-reason" className="mb-1 block text-sm font-medium">Mensaje que verá el estudiante</label>
        <Textarea
          id="rejection-reason"
          ref={reasonRef}
          value={reason}
          maxLength={MAX_REASON_LENGTH + 50}
          aria-invalid={problem}
          aria-describedby="reason-hint reason-error"
          inputClassName="min-h-24"
          onChange={(event) => onReasonChange(event.target.value)}
        />
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span id="reason-hint">Mínimo {MIN_REASON_LENGTH} caracteres. Las plantillas se pueden editar.</span>
          <span className="tabular-nums">{length}/{MAX_REASON_LENGTH}</span>
        </div>
        <p id="reason-error" role="alert" hidden={!problem} className="mt-1 flex items-start gap-1 text-xs text-destructive-foreground">
          {problem && <><TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />{length < MIN_REASON_LENGTH ? `El motivo debe tener al menos ${MIN_REASON_LENGTH} caracteres.` : `El motivo no puede superar los ${MAX_REASON_LENGTH} caracteres.`}</>}
        </p>
      </fieldset>
      <Effect item={item} mode="reject" />
    </>
  )
}

/** The decision column: who the student is, what to check, approve with an explicit expiry or reject with a reason, and the advance to the next document. */
export function DecisionPanel(props: DecisionPanelProps) {
  const { item, mode, previewBlocked, pending } = props
  const dateRef = useRef<HTMLInputElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const inReview = item.status === 'en_revision'
  const problem = decisionProblem({ mode, expiry: props.expiry, reason: props.reason, today: props.today, previewBlocked })

  // Choosing a decision moves the keyboard to its first field, so A / R followed by typing just works.
  useEffect(() => {
    if (mode === 'approve') dateRef.current?.focus()
    if (mode === 'reject') reasonRef.current?.focus()
  }, [mode])

  return (
    <aside aria-label="Decisión de revisión" className={cn('flex min-h-0 min-w-0 flex-col rounded-2xl border bg-card shadow-xs/5 @3xl:overflow-hidden', props.className)}>
      <header className="shrink-0 border-b px-3.5 py-3">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-tone-primary-foreground">{initials(item.student.full_name)}</span>
          <div className="min-w-0">
            <h3 data-detail-heading tabIndex={-1} className="m-0 text-base leading-tight font-semibold outline-none">{item.student.full_name}</h3>
            <small className="text-muted-foreground">Doc. {item.student.document_number}{item.student.nationality ? ` · ${item.student.nationality}` : ''}</small>
          </div>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 content-start gap-3.5 p-3.5 @3xl:overflow-y-auto">
        <ContextList item={item} />
        {inReview ? (
          <>
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-semibold">Verificar antes de decidir</legend>
              <ul className="m-0 grid list-none gap-1 p-0">
                {CHECKLIST.map((text, index) => (
                  <li key={text}>
                    <label className="flex min-h-7 cursor-pointer items-start gap-2 text-sm">
                      <input type="checkbox" checked={props.checks[index] ?? false} onChange={(event) => props.onCheck(index, event.target.checked)} className="mt-0.5 size-4 accent-primary" />
                      {text}
                    </label>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-muted-foreground">Ayuda de revisión: no se guarda ni bloquea la decisión.</p>
            </fieldset>

            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1.5 p-0 text-sm font-semibold">Decisión</legend>
              <div role="group" aria-label="Aprobar o rechazar" className="grid grid-cols-2 gap-0.5 rounded-lg bg-muted p-0.5">
                <Button
                  variant="ghost"
                  aria-pressed={mode === 'approve'}
                  disabled={previewBlocked}
                  aria-describedby={previewBlocked ? 'approve-needs-preview' : undefined}
                  onClick={() => props.onModeChange('approve')}
                  className="min-h-9 text-muted-foreground aria-pressed:bg-card aria-pressed:text-success-foreground aria-pressed:shadow-xs/10"
                >
                  <Check aria-hidden="true" />Aprobar <Kbd className="max-lg:hidden">A</Kbd>
                </Button>
                <Button
                  variant="ghost"
                  aria-pressed={mode === 'reject'}
                  onClick={() => props.onModeChange('reject')}
                  className="min-h-9 text-muted-foreground aria-pressed:bg-card aria-pressed:text-destructive-foreground aria-pressed:shadow-xs/10"
                >
                  <X aria-hidden="true" />Rechazar <Kbd className="max-lg:hidden">R</Kbd>
                </Button>
              </div>
            </fieldset>

            {mode === 'approve' && <ApproveForm item={item} expiry={props.expiry} onExpiryChange={props.onExpiryChange} today={props.today} dateRef={dateRef} />}
            {mode === 'reject' && <RejectForm item={item} reason={props.reason} onReasonChange={props.onReasonChange} reasonRef={reasonRef} />}
          </>
        ) : (
          <Result item={item} today={props.today} />
        )}
        <PreviousSubmissions item={item} />
      </div>

      {inReview && (
        <footer className="sticky bottom-0 z-10 grid shrink-0 gap-2 rounded-b-2xl border-t bg-card px-3.5 py-3 @3xl:static">
          {previewBlocked && props.previewHint !== null && <p id="approve-needs-preview" className="m-0 text-xs text-muted-foreground">{props.previewHint}</p>}
          {props.error && <p role="alert" className="m-0 text-sm text-destructive-foreground">{props.error}</p>}
          <Button size="lg" variant={mode === 'reject' ? 'destructive' : 'default'} loading={pending} disabled={problem !== null} onClick={props.onSubmit}>
            {mode === 'approve' ? 'Aprobar y siguiente' : mode === 'reject' ? 'Rechazar y siguiente' : 'Elige aprobar o rechazar'}
            {mode && <Kbd className="bg-white/20 text-white max-lg:hidden">Ctrl+Enter</Kbd>}
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{props.nextName ? `Siguiente: ${props.nextName}` : 'Es el último documento en revisión'}</span>
            <Button size="sm" variant="ghost" onClick={props.onSkip}>Saltar sin decidir <Kbd className="max-lg:hidden">J</Kbd></Button>
          </div>
        </footer>
      )}
    </aside>
  )
}
