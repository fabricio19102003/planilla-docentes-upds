import { ArrowUpRight, FileClock, Hourglass, Link2, Scale, TicketCheck, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { useAssignFinancialTicket, useCorrectFinancialTicket, useFinancialTicket, useResolveFinancialTicket } from '@/api/hooks/useFinancialTickets'
import { useStaff } from '@/api/hooks/useReenrollment'
import { useTakenFrom } from '@/components/shared/useTakenFrom'
import { AssigneeAvatar, SectionCard, SectionHeader } from '@/components/reenrollment/TicketParts'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import {
  AMOUNT_CHOICES, amountOutcome, REASON_MAX, TERM_CHOICES, asksPayment, correctionSummary, decisionText, financialStatus, kindHelp, kindLabel, otherOutcome, paymentChoices, paymentOutcome, planComparison, refusalWarning, resolutionText, resolveBlockReason,
  resolveConsequence, resolvePayload, resolveProblem, ticketSource, lastExtensionDay, lapsedDocumentPath, lapsedDocumentText, paidLineText, paymentLineText, type AmountChoice, type FinancialTicketDetail, type TermDecision, type TermForm, type TicketPayment,
} from '@/lib/financialTickets'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { paymentPeriodName } from '@/lib/payments'
import { assigneeLabel, canTake } from '@/lib/reenrollmentBoard'
import { changePath } from '@/lib/reenrollmentRequestLink'
import { formatBs, formatImportTime, type SheetTone } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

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

function Assignee({ ticket }: { ticket: FinancialTicketDetail }) {
  const { user } = useAuth()
  const staff = useStaff()
  const assign = useAssignFinancialTicket()
  const set = (userId: number | null) => assign.mutate({ id: ticket.id, userId })
  const items = [{ value: null, label: 'Sin asignar' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]
  return (
    <div className="space-y-2 rounded-xl border bg-card px-3 py-2" role="group" aria-label="Responsable">
      <div className="flex flex-wrap items-center gap-2">
        <AssigneeAvatar assignee={ticket.assignee} size="md" />
        <span className="text-sm font-semibold text-foreground">{assigneeLabel(ticket.assignee)}</span>
        <span className="flex gap-1">
          {canTake(ticket.assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={assign.isPending} onClick={() => assign.mutate({ id: ticket.id, userId: user.id, expectedUserId: ticket.assignee?.id ?? null })}>Tomar</Button>}
          {ticket.assignee && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => set(null)}>Quitar</Button>}
        </span>
        <span className="ml-auto flex min-w-48 items-center gap-2 max-sm:ml-0 max-sm:w-full">
          <Label htmlFor="financial-assignee" className="shrink-0 text-xs text-muted-foreground">Asignar a</Label>
          <Select value={ticket.assignee ? String(ticket.assignee.id) : null} items={items} disabled={assign.isPending || !staff.data}
            onValueChange={(value) => set(value ? Number(value) : null)}>
            <SelectTrigger id="financial-assignee" size="sm" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
            <SelectPopup>{items.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
          </Select>
        </span>
      </div>
      {assign.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(assign.error, 'No se pudo cambiar el responsable.')}</AlertTitle></Alert>}
    </div>
  )
}

function Lines({ title, lines, empty }: { title: string; lines: string[]; empty: string }) {
  return (
    <div className="rounded-lg border">
      <h4 className="border-b px-3 py-2 text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h4>
      {lines.length === 0 ? <p className="px-3 py-2 text-sm text-muted-foreground">{empty}</p> : (
        <ul className="divide-y text-sm">{lines.map((line, index) => <li key={index} className="px-3 py-2 wrap-anywhere">{line}</li>)}</ul>
      )}
    </div>
  )
}

function Choices<Value extends string>({ legend, name, choices, value, onChange }: {
  legend: string; name: string; choices: { value: Value; label: string; consequence: string }[]; value: Value | null; onChange: (value: Value) => void
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-foreground">{legend}</legend>
      {choices.map((choice) => (
        <label key={choice.value} className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 has-checked:border-primary has-checked:bg-primary/8">
          <input type="radio" name={name} value={choice.value} checked={value === choice.value} required className="mt-0.5 size-4 shrink-0 accent-primary"
            aria-describedby={`${name}-${choice.value}-hint`} onChange={() => onChange(choice.value)} />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-foreground">{choice.label}</span>
            <span id={`${name}-${choice.value}-hint`} className="block text-xs text-muted-foreground">{choice.consequence}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function ResolveForm({ ticket }: { ticket: FinancialTicketDetail }) {
  const resolve = useResolveFinancialTicket()
  const taken = useTakenFrom()
  const [reason, setReason] = useState('')
  // A choice about the money only holds for the payments it was made on: with others it is asked again (S49).
  const [choice, setChoice] = useState<{ payment: TicketPayment; seen: string } | null>(null)
  const payment = choice?.seen === ticket.seen ? choice.payment : null
  const [decision, setDecision] = useState<TermDecision | null>(null)
  const [lastDay, setLastDay] = useState('')
  const [amount, setAmount] = useState<AmountChoice | null>(null)
  const today = getTodayInBolivia()
  const term: TermForm | undefined = ticket.term ? { decision, lastDay, money: ticket.term.money, today } : undefined
  const problem = resolveProblem(reason)
  const blocked = resolveBlockReason(ticket.kind, reason, payment, term, amount)
  const warning = asksPayment(ticket.kind, term) ? refusalWarning(ticket, payment) : null
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => { event.preventDefault(); if (!blocked) resolve.mutate({ id: ticket.id, ...resolvePayload(ticket.kind, reason, payment, term, ticket.seen, amount) }, { onSuccess: () => taken.tell(ticket.assignee) }) }}
    >
      <Alert variant="warning" role="note">
        <AlertTitle>Qué pasa al cerrarlo</AlertTitle>
        <AlertDescription>{resolveConsequence(ticket, decision)}</AlertDescription>
      </Alert>
      {ticket.kind === 'ajuste_por_cambio' && (
        <Choices legend="Qué monto vale" name="ticket-amount" choices={AMOUNT_CHOICES} value={amount}
          onChange={(value) => { resolve.reset(); setAmount(value) }} />
      )}
      {ticket.term && (
        <Choices legend="Qué decides" name="term-decision" choices={TERM_CHOICES} value={decision}
          onChange={(value) => { resolve.reset(); setDecision(value) }} />
      )}
      {decision === 'extend' && (
        <div>
          <Label htmlFor="term-last-day">Último día para pagar</Label>
          <Input id="term-last-day" type="date" min={today} max={lastExtensionDay(today)} value={lastDay} required
            onChange={(event) => { resolve.reset(); setLastDay(event.target.value) }} />
        </div>
      )}
      {asksPayment(ticket.kind, term) && !ticket.term && (
        <Lines title="Pagos que cubre este cierre" empty="No hay pagos registrados." lines={ticket.payments.map(paymentLineText)} />
      )}
      {asksPayment(ticket.kind, term) && (
        <Choices legend="Qué pasa con el pago" name="ticket-payment" choices={paymentChoices(ticket.kind)} value={payment}
          onChange={(value) => { resolve.reset(); setChoice({ payment: value, seen: ticket.seen }) }} />
      )}
      {warning && <Alert variant="error" role="alert"><AlertTitle>{warning}</AlertTitle></Alert>}
      <div>
        <Label htmlFor="resolve-reason">Motivo</Label>
        <Textarea id="resolve-reason" value={reason} maxLength={REASON_MAX} aria-describedby="resolve-reason-hint"
          onChange={(event) => { resolve.reset(); setReason(event.target.value) }} />
        <p id="resolve-reason-hint" className="mt-1 text-xs text-muted-foreground">
          {reason && problem ? problem : 'Lo ve solo el personal; queda registrado con tu nombre.'}
        </p>
      </div>
      {resolve.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(resolve.error, 'No se pudo cerrar el ticket.')}</AlertTitle></Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={blocked !== null} aria-describedby={blocked ? 'resolve-block-reason' : undefined} loading={resolve.isPending}>Cerrar ticket</Button>
        <DisabledReason id="resolve-block-reason">{blocked}</DisabledReason>
      </div>
    </form>
  )
}

/** What was paid, what is missing and what Registro decided before, to decide about an expired term. */
function ExpiredTermFacts({ term, payment }: { term: NonNullable<FinancialTicketDetail['term']>; payment: TicketPayment | null }) {
  return (
    <>
      {term.last_day && <p className="text-sm font-semibold text-foreground">El plazo terminó el {formatDateInBolivia(term.last_day)}.</p>}
      {term.reclassified.length > 0 && (
        <p className="text-sm text-foreground">
          Pagó en {term.reclassified.map((name) => `«${name}»`).join(', ')}, que ahora es de un curso intensivo: ese pago ya no cuenta aquí.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Lines title="Lo que pagó" empty="No hay pagos de este período." lines={term.paid.map((line) => paidLineText(line, payment))} />
        <Lines title="Lo que falta" empty="No falta nada." lines={term.missing.map((item) => `${item.label}: ${formatBs(item.amount)}`)} />
      </div>
      <Lines title="Decisiones anteriores de la solicitud" empty="No hay decisiones anteriores."
        lines={term.decisions.map((item) => [
          kindLabel(item.kind), decisionText(item) ?? resolutionText(item), paymentOutcome(item.payment), item.reason, item.resolved_by?.full_name,
        ].filter(Boolean).join(' · '))} />
    </>
  )
}

/** Registro changes what it decided about the money; the earlier decision stays in the history. */
function CorrectForm({ ticket }: { ticket: FinancialTicketDetail }) {
  const correct = useCorrectFinancialTicket()
  const taken = useTakenFrom()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const problem = resolveProblem(reason)
  if (!ticket.payment) return null
  const after = otherOutcome(ticket.payment)
  if (!open) return <Button type="button" variant="outline" size="sm" onClick={() => { correct.reset(); setOpen(true) }}>Corregir resultado</Button>
  return (
    <form className="space-y-3 border-t pt-3" onSubmit={(event) => { event.preventDefault(); if (!problem) { correct.reset(); setConfirming(true) } }}>
      <p className="font-medium text-foreground">Cambiar a: «{paymentOutcome(after)}»</p>
      <div>
        <Label htmlFor="correct-reason">Motivo de la corrección</Label>
        <Textarea id="correct-reason" value={reason} maxLength={REASON_MAX} aria-describedby="correct-reason-hint"
          onChange={(event) => { correct.reset(); setReason(event.target.value) }} />
        <p id="correct-reason-hint" className="mt-1 text-xs text-muted-foreground">
          {reason && problem ? problem : 'Lo ve solo el personal; queda registrado con tu nombre.'}
        </p>
      </div>
      {correct.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(correct.error, 'No se pudo corregir el resultado.')}</AlertTitle></Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={correct.isPending} onClick={() => setOpen(false)}>Volver</Button>
        <Button type="submit" disabled={problem !== null}>Corregir resultado</Button>
      </div>
      <ConfirmAlertDialog
        summary={confirming ? correctionSummary(ticket, reason) : null}
        pending={correct.isPending}
        onConfirm={() => correct.mutate({ id: ticket.id, reason: reason.trim(), payment: after }, {
          onSuccess: () => { taken.tell(ticket.assignee); setOpen(false); setReason('') },
          onSettled: () => setConfirming(false),
        })}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}

function History({ entries }: { entries: FinancialTicketDetail['history'] }) {
  if (entries.length === 0) return null
  return (
    <div className="space-y-1.5 border-t pt-3">
      <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Decisiones anteriores</h4>
      <ul aria-label="Decisiones anteriores" className="divide-y rounded-lg border">
        {entries.map((entry) => (
          <li key={entry.at} className="space-y-0.5 px-3 py-2">
            <p className="font-medium text-foreground">{paymentOutcome(entry.payment)}</p>
            {entry.reason && <p className="whitespace-pre-wrap wrap-anywhere">{entry.reason}</p>}
            <p className="text-xs text-muted-foreground">{formatImportTime(entry.at)}{entry.by && ` · ${entry.by.full_name}`}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

function LapsedDocumentSection({ ticket, lapsed }: { ticket: FinancialTicketDetail; lapsed: NonNullable<FinancialTicketDetail['lapsed']> }) {
  const review = lapsedDocumentPath(lapsed, ticket.student.document_number, getTodayInBolivia())
  return (
    <Section title="Documento vencido" icon={FileClock} tone="warning">
      <p className="text-sm font-semibold text-foreground wrap-anywhere">{lapsedDocumentText(lapsed)}</p>
      <Link to={review ?? `/students/${lapsed.student_id}`} className="inline-flex items-center gap-1 text-sm font-medium text-foreground underline underline-offset-4">
        {review ? 'Ver la revisión de documentos' : 'Ver el documento en su ficha'}<ArrowUpRight aria-hidden="true" className="size-3.5" />
      </Link>
    </Section>
  )
}

function Body({ ticket }: { ticket: FinancialTicketDetail }) {
  const source = ticketSource(ticket)
  const comparison = planComparison(ticket)
  const compared = comparison.expected.length > 0 || comparison.assigned.length > 0
  return (
    <>
      <p className="text-sm text-muted-foreground">{kindHelp(ticket.kind, ticket.source)}</p>
      <Section title="Estudiante y origen" icon={Link2} tone="info">
        <dl className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-muted-foreground">Estudiante</dt>
            <dd><Link to={`/students/${ticket.student.id}`} className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4">
              Ver ficha de {ticket.student.full_name}<ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Link></dd>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-muted-foreground">{source.label}</dt>
            <dd>{source.to
              ? <Link to={source.to} className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4">{source.action}<ArrowUpRight aria-hidden="true" className="size-3.5" /></Link>
              : <span className="text-muted-foreground">Sin solicitud que abrir</span>}</dd>
          </div>
          {ticket.payment_period && (
            <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted-foreground">Período de pago</dt><dd>{paymentPeriodName(ticket.payment_period)}</dd></div>
          )}
        </dl>
      </Section>
      {ticket.lapsed && <LapsedDocumentSection ticket={ticket} lapsed={ticket.lapsed} />}
      {ticket.adjustment && (
        <Section title="Montos del cambio" icon={Scale} tone="violet">
          <dl className="grid grid-cols-3 gap-2 text-sm">
            {([['Antes', ticket.adjustment.before], ['Después', ticket.adjustment.after], ['Pagado', ticket.adjustment.paid]] as const).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="font-bold tabular-nums text-foreground">{formatBs(value)}</dd>
              </div>
            ))}
          </dl>
          <Link to={changePath(ticket.adjustment.change_id)} className="inline-flex items-center gap-1 text-sm font-medium text-foreground underline underline-offset-4">
            Ver el cambio<ArrowUpRight aria-hidden="true" className="size-3.5" />
          </Link>
        </Section>
      )}
      {compared && (
        <Section title="Lo que corresponde y lo que tiene" icon={Scale} tone="violet">
          {comparison.summary.length > 0 && (
            <ul className="space-y-1 text-sm font-semibold text-foreground">{comparison.summary.map((line) => <li key={line}>{line}</li>)}</ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Lines title="Según su elección" lines={comparison.expected} empty="Sin datos de la elección." />
            <Lines title="En el portal de pagos" lines={comparison.assigned} empty="No tiene plantillas asignadas." />
          </div>
        </Section>
      )}
      {ticket.term && (
        <Section title="Plazo vencido" icon={Hourglass} tone="warning"><ExpiredTermFacts term={ticket.term} payment={ticket.payment} /></Section>
      )}
      <Section title="Responsable" icon={UserRound}><Assignee ticket={ticket} /></Section>
      <Section title={ticket.status === 'abierto' ? 'Cerrar el ticket' : 'Cómo se cerró'} icon={TicketCheck} tone={ticket.status === 'abierto' ? 'warning' : 'success'}>
        {ticket.status === 'abierto' ? <ResolveForm ticket={ticket} /> : (
          <div className="space-y-1 text-sm">
            <p className="font-medium text-foreground">{resolutionText(ticket)}</p>
            {decisionText(ticket) && <p className="font-semibold text-foreground">{decisionText(ticket)}</p>}
            {paymentOutcome(ticket.payment) && <p className="font-semibold text-foreground">{paymentOutcome(ticket.payment)}</p>}
            {amountOutcome(ticket.amount) && <p className="font-semibold text-foreground">{amountOutcome(ticket.amount)}</p>}
            {ticket.reason && <p className="whitespace-pre-wrap rounded-md border bg-muted/60 px-2.5 py-1.5">{ticket.reason}</p>}
            <p className="text-muted-foreground">
              {ticket.resolved_at && formatImportTime(ticket.resolved_at)}{ticket.resolved_by && ` · ${ticket.resolved_by.full_name}`}
            </p>
            <History entries={ticket.history ?? []} />
            {ticket.correctable && <CorrectForm key={ticket.payment} ticket={ticket} />}
          </div>
        )}
      </Section>
    </>
  )
}

export function FinancialTicketSheet({ ticketId, onClose }: { ticketId: number | null; onClose: () => void }) {
  const detail = useFinancialTicket(ticketId)
  const ticket = detail.data
  const status = ticket ? financialStatus(ticket.status) : null
  return (
    <Sheet open={ticketId !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetPopup className="sm:max-w-2xl">
        <SheetHeader className="shrink-0 gap-2 border-b">
          <div className="flex flex-wrap items-center gap-2 pr-10">
            {status && <Badge variant={status.variant}>{status.label}</Badge>}
            {ticket && <span className="rounded-md border px-1.5 py-0.5 font-mono text-xs font-bold text-foreground">#{ticket.id}</span>}
          </div>
          <SheetTitle className="text-xl font-extrabold leading-tight">{ticket ? kindLabel(ticket.kind) : 'Ticket financiero'}</SheetTitle>
          <SheetDescription className="font-medium text-foreground/75">
            {ticket && <>{ticket.student.full_name} · {ticket.student.document_number} · abierto el {formatImportTime(ticket.opened_at)}</>}
          </SheetDescription>
        </SheetHeader>
        <SheetPanel className="space-y-4 bg-muted/30">
          {detail.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(detail.error, 'No se pudo cargar el ticket.')}</AlertTitle></Alert>}
          {!ticket && !detail.isError && <p role="status" className="text-sm text-muted-foreground">Cargando ticket…</p>}
          {ticket && <Body key={ticket.id} ticket={ticket} />}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  )
}
