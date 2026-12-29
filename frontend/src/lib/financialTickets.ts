// Staff side of the financial tickets (enrollment-order S5, S24).

import type { IdentityDocument } from './migrationDocumentsState.ts'
import { reviewQueuePath } from './migrationReviewQueue.ts'
import { conceptLabel, isChargeConcept } from './payments.ts'
import { requestPath } from './reenrollmentRequestLink.ts'
import { formatBs, type Assignee, type BadgeVariant } from './reenrollmentState.ts'
import { formatDateInBolivia, getTodayInBolivia, parseServerTime } from './boliviaDates.ts'
import { addDays } from './reenrollmentWaiting.ts'

export const TICKET_KINDS = ['plan_distinto', 'cobro_faltante', 'pago_fuera_de_plazo', 'curso_no_abierto', 'pago_sin_inscripcion', 'plazo_vencido', 'ajuste_por_cambio', 'documento_vencido'] as const
export type FinancialTicketKind = (typeof TICKET_KINDS)[number]
export type FinancialTicketStatus = 'abierto' | 'resuelto'
export type TicketPayment = 'usable' | 'not_usable'
/** What Registro decides about an expired term (S48). */
export type TermDecision = 'release' | 'extend'
/** Which amount applies after a withdrawal (enrollment-changes C10). */
export type AmountChoice = 'nuevo' | 'anterior'
export type TicketSourceType = 'rematricula' | 'intensivo'

export interface FinancialTicket {
  id: number
  kind: FinancialTicketKind
  status: FinancialTicketStatus
  /** `id` is null when the student paid a course without ever requesting it. */
  source: { type: TicketSourceType; id: number | null; course_id?: number | null } | null
  term_code: string | null
  student: { id: number; full_name: string; document_number: string }
  assignee: Assignee | null
  opened_at: string
  resolved_at: string | null
  resolved_via: 'reporte' | 'registro' | 'eleccion' | 'documento' | null
  /** What Registro decided about the money of a closed ticket; null for any other. */
  payment: TicketPayment | null
  decision: TermDecision | null
  extended_until: string | null
  /** Which amount applies, once an `ajuste_por_cambio` is closed. */
  amount?: AmountChoice | null
}

export interface ExpectedConcept { concept: string; label: string; amount: number; cuotas: number }
export interface AssignedPlantilla { concept: string | null; plantilla: string; amount: number; cuotas: number }

/** Another closed ticket of the same request, as the expired term shows it. */
export interface EarlierDecision {
  id: number
  kind: FinancialTicketKind
  resolved_via: FinancialTicket['resolved_via']
  decision: TermDecision | null
  extended_until: string | null
  payment: TicketPayment | null
  reason: string | null
  resolved_at: string
  resolved_by: Assignee | null
}

export interface PaymentLine {
  plantilla: string; installment: number | null; amount: number; paid_on: string | null
  /** Paid in «Otro cobro»: it keeps the seat, but closing decides nothing about it (S55). */
  other?: boolean
}

/** What was paid and what is missing when a term ran out. */
export interface ExpiredTerm {
  last_day: string | null
  /** There is money of the choice, so releasing also says what happens to it. */
  money: boolean
  paid: PaymentLine[]
  /** Plantillas the student paid in that were later given to an intensive course (S50). */
  reclassified: string[]
  missing: { label: string; amount: number }[]
  decisions: EarlierDecision[]
}

/** An earlier decision about the money, kept when Registro corrects it. */
export interface OutcomeDecision { payment: TicketPayment; reason: string | null; by: Assignee | null; at: string }

export interface FinancialTicketDetail extends FinancialTicket {
  expected: ExpectedConcept[]
  assigned: AssignedPlantilla[]
  payment_period: { year: number; period: number } | null
  reason: string | null
  resolved_by: Assignee | null
  history: OutcomeDecision[]
  /** False once an enrollment used the payment. */
  correctable: boolean
  /** Saying the money cannot be used would annul a live request. */
  not_usable_annuls: boolean
  term: ExpiredTerm | null
  /** The payments closing it would cover, and the opaque mark of them that closing sends back (S49). */
  payments: PaymentLine[]
  seen: string
  /** Only for `ajuste_por_cambio`. */
  adjustment?: { before: number; after: number; paid: number; change_id: number } | null
  /** Only for `documento_vencido`. */
  lapsed?: LapsedDocument | null
}

/** The document whose approval expired; `status` and `submission_id` say what there is to review now. */
export interface LapsedDocument {
  label: string
  expires_on: string
  student_id: number
  status: IdentityDocument['status']
  submission_id: number | null
}

export function lapsedDocumentText({ label, expires_on: expiresOn }: LapsedDocument): string {
  return `${label} · venció el ${formatDateInBolivia(expiresOn)}`
}

export function lapsedDocumentPath({ status, expires_on, submission_id }: LapsedDocument, documentNumber: string, today: string): string | null {
  return reviewQueuePath({ status, expires_on, submission_id } as IdentityDocument, documentNumber, today)
}

export function paymentLineText({ plantilla, amount, paid_on: paidOn, other }: PaymentLine): string {
  return `«${plantilla}»: ${formatBs(amount)}${paidOn ? ` el ${formatDateInBolivia(paidOn)}` : ''}${other ? ' · Otro cobro' : ''}`
}

/** A line of «Lo que pagó»: a payment closed as refunded or moved says so, since it is also still missing. */
export function paidLineText(line: PaymentLine, outcome: TicketPayment | null): string {
  return `${paymentLineText(line)}${outcome === 'not_usable' && !line.other ? ' · ya no sirve' : ''}`
}

export interface FinancialCounters {
  abierto: number
  resuelto: number
  sin_responsable: number
  abiertos_por_tipo: Partial<Record<FinancialTicketKind, number>>
}

export interface FinancialTicketPage {
  items: FinancialTicket[]
  total: number
  page: number
  page_size: number
  counters: FinancialCounters
}

// ── Blocking a re-enrollment ─────────────────────────────────────────────────

export interface OpenTicket { id: number; kind: FinancialTicketKind }

export function financialTicketPath(id: number): string {
  return `/financial-tickets?ticket=${id}`
}

/** Why a request with an open ticket cannot be completed, as the API says it. */
export function openTicketBlockReason(ticket: OpenTicket | null | undefined): string | null {
  return ticket ? 'No se puede completar: hay un ticket financiero abierto' : null
}

// ── Words ────────────────────────────────────────────────────────────────────

const KINDS: Record<FinancialTicketKind, { label: string; help: string }> = {
  plan_distinto: {
    label: 'Plan distinto al elegido',
    help: 'Finanzas suscribió al estudiante a un plan que no es el de su elección. Mientras esté abierto, el estudiante no debe pagar.',
  },
  cobro_faltante: {
    label: 'Falta un cobro',
    help: 'A la suscripción del estudiante le falta una plantilla que su elección exige. Mientras esté abierto, el estudiante no debe pagar.',
  },
  pago_fuera_de_plazo: {
    label: 'Pago fuera de plazo',
    help: 'El pago tiene fecha posterior al plazo y el cupo ya no está reservado. Hay que verlo con Finanzas.',
  },
  curso_no_abierto: {
    label: 'Curso no abierto',
    help: 'El estudiante pagó un curso intensivo que no se abrió. Hay que ver con Finanzas qué pasa con su pago.',
  },
  pago_sin_inscripcion: {
    label: 'Pago sin inscripción',
    help: 'Hay un pago de un curso intensivo sin una inscripción confirmada: anulada, cancelada antes de importar el pago, nunca pedida o frenada porque su documento no está aprobado.',
  },
  plazo_vencido: {
    label: 'Plazo vencido con pago o ticket',
    help: 'Terminó el plazo para pagar de un estudiante que ya pagó algo o tuvo un ticket, así que su lugar no se libera solo. Decide tú si se libera o si le das más plazo.',
  },
  ajuste_por_cambio: {
    label: 'Ajuste por cambio',
    help: 'Se retiró una materia y el monto de la rematrícula cambia. Decide con Finanzas qué monto vale.',
  },
  documento_vencido: {
    label: 'Documento vencido con pago',
    help: 'El estudiante pagó y no puede avanzar porque venció la aprobación de su documento. Su lugar se mantiene y el plazo está detenido; se cierra solo cuando un documento nuevo lo deja seguir.',
  },
}

export function kindLabel(kind: string): string {
  return KINDS[kind as FinancialTicketKind]?.label ?? kind.replaceAll('_', ' ')
}

const UNUSED_REENROLLMENT_HELP = 'Hay dinero pagado de una rematrícula sin efecto: solicitud anulada, lugar liberado o documento sin aprobar. Hay que ver con Finanzas qué pasa con ese pago.'

export function kindHelp(kind: string, source?: FinancialTicket['source']): string {
  if (kind === 'pago_sin_inscripcion' && source?.type === 'rematricula') return UNUSED_REENROLLMENT_HELP
  return KINDS[kind as FinancialTicketKind]?.help ?? 'Revisa el caso con Finanzas.'
}

export const KIND_ITEMS = TICKET_KINDS.map((value) => ({ value, label: kindLabel(value) }))

export function financialStatus(status: FinancialTicketStatus): { label: string; variant: BadgeVariant } {
  return status === 'abierto' ? { label: 'Abierto', variant: 'warning' } : { label: 'Resuelto', variant: 'success' }
}

export function openTicketsLabel(count: number): string {
  if (count === 0) return 'No hay tickets abiertos'
  return count === 1 ? '1 ticket financiero abierto' : `${count} tickets financieros abiertos`
}

const RESOLVED_VIA = {
  reporte: 'Se cerró solo: el reporte de pagos ya coincide',
  registro: 'Lo cerró Registro',
  eleccion: 'Se cerró solo: ya no aplica porque la elección o la inscripción cambió',
  documento: 'Se cerró solo: el documento nuevo deja seguir la solicitud',
}

export function resolutionText(ticket: Pick<FinancialTicket, 'resolved_via'>): string | null {
  return ticket.resolved_via ? RESOLVED_VIA[ticket.resolved_via] : null
}

export function ticketSource(ticket: Pick<FinancialTicket, 'source' | 'term_code'>): { label: string; to: string | null; action: string | null } {
  const { source, term_code: term } = ticket
  if (!source) return { label: 'Sin solicitud asociada', to: null, action: null }
  const request = source.type === 'rematricula'
  const label = `${request ? 'Rematrícula' : 'Curso intensivo'}${term ? ` ${term}` : ''}`
  if (source.id === null) {
    return !request && source.course_id != null
      ? { label, to: `/intensive-courses?course=${source.course_id}`, action: 'Ver curso' }
      : { label, to: null, action: null }
  }
  return request
    ? { label, to: requestPath(source.id), action: 'Ver solicitud' }
    : { label, to: `/intensive-courses?enrollment=${source.id}`, action: 'Ver inscripción' }
}

const money = (amount: number, cuotas: number) => `${formatBs(amount)} × ${cuotas} ${cuotas === 1 ? 'cuota' : 'cuotas'}`

function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`
}

function charges(concept: string | null): string {
  if (!concept) return 'no tiene concepto asignado'
  return concept === 'intensivo' ? 'cobra un curso intensivo' : `cobra ${conceptLabel(concept)}`
}

/** What the choice expects against what Finanzas subscribed, in sentences. */
export function planComparison({ expected, assigned }: Pick<FinancialTicketDetail, 'expected' | 'assigned'>) {
  const wanted = new Set(expected.map((item) => item.concept))
  const found = new Set(assigned.map((item) => item.concept))
  const extra = assigned.map((item) => item.concept)
    .filter((code): code is string => code !== null && !isChargeConcept(code) && !wanted.has(code))
  const missing = expected.filter((item) => !found.has(item.concept))
  const summary: string[] = []
  if (expected.length > 0) {
    if (extra.length > 0) summary.push(`Está suscrito a un plan que no eligió: ${listed([...new Set(extra)].map(conceptLabel))}.`)
    if (missing.length > 0) summary.push(`No tiene ninguna plantilla de: ${listed(missing.map((item) => item.label))}.`)
  }
  return {
    expected: expected.map((item) => `${item.label}: ${money(item.amount, item.cuotas)}`),
    assigned: assigned.map((item) => `«${item.plantilla}» ${charges(item.concept)}: ${money(item.amount, item.cuotas)}`),
    summary,
  }
}

// ── Closing ──────────────────────────────────────────────────────────────────

export const REASON_MIN = 5
export const REASON_MAX = 500

export function resolveProblem(reason: string): string | null {
  const length = reason.trim().length
  return length < REASON_MIN || length > REASON_MAX ? `El motivo debe tener entre ${REASON_MIN} y ${REASON_MAX} caracteres.` : null
}

// Closing a ticket about money (S28) decides whether that payment still counts.
const MONEY_KINDS: string[] = ['pago_fuera_de_plazo', 'pago_sin_inscripcion', 'curso_no_abierto']

const MAX_EXTENSION_DAYS = 60

export function lastExtensionDay(today: string): string {
  return addDays(today, MAX_EXTENSION_DAYS)
}

export const TERM_CHOICES: { value: TermDecision; label: string; consequence: string }[] = [
  {
    value: 'release', label: 'Liberar el lugar',
    consequence: 'El estudiante pierde su lugar en el grupo y se le avisa. Para revertirlo, reabre la solicitud.',
  },
  {
    value: 'extend', label: 'Dar más plazo',
    consequence: 'Conserva su lugar hasta el día que elijas, y los pagos hechos hasta ese día cuentan: si ya está completo, se envía a Registro enseguida.',
  },
]

/** What the two-option form of an expired term holds, and what the server said about it. */
export interface TermForm { decision: TermDecision | null; lastDay: string; money: boolean; today: string }

export function asksPayment(kind: string, term?: TermForm): boolean {
  if (kind === 'plazo_vencido') return term?.decision === 'release' && term.money
  return MONEY_KINDS.includes(kind)
}

export const PAYMENT_CHOICES: { value: TicketPayment; label: string; consequence: string }[] = [
  {
    value: 'usable', label: 'El estudiante puede usar este pago para inscribirse',
    consequence: 'Puede inscribirse con él sin pagar de nuevo. Si se liberó su lugar, puedes reabrir la solicitud, si el grupo tiene cupo.',
  },
  {
    value: 'not_usable', label: 'El pago ya no sirve para inscribirse, por ejemplo porque se devolvió',
    consequence: 'El estudiante no podrá inscribirse con este pago. Si paga de nuevo, se abre otro ticket.',
  },
]

const NOT_OPENED_USABLE = 'El pago no se descarta, pero la inscripción a un curso que no se abrió no se puede reabrir: el traslado o la devolución se ve con Finanzas.'

/** The two outcomes, with what each one means for this kind of ticket. */
export function paymentChoices(kind: string): typeof PAYMENT_CHOICES {
  if (kind !== 'curso_no_abierto') return PAYMENT_CHOICES
  return PAYMENT_CHOICES.map((choice) => (choice.value === 'usable' ? { ...choice, consequence: NOT_OPENED_USABLE } : choice))
}

export function otherOutcome(payment: TicketPayment): TicketPayment {
  return payment === 'usable' ? 'not_usable' : 'usable'
}

/** The confirmation of a correction: what was decided, what it becomes and what that means. */
export function correctionSummary(ticket: Pick<FinancialTicket, 'kind' | 'payment'> & { not_usable_annuls?: boolean }, reason: string) {
  const before = ticket.payment ?? 'usable'
  const after = otherOutcome(before)
  return {
    title: 'Corregir el resultado del pago', confirmLabel: 'Corregir resultado',
    tone: after === 'not_usable' ? 'destructive' as const : 'default' as const,
    rows: [
      { label: 'Antes', value: paymentOutcome(before)! }, { label: 'Ahora', value: paymentOutcome(after)! },
      { label: 'Motivo', value: reason.trim() },
    ],
    consequence: [paymentChoices(ticket.kind).find((choice) => choice.value === after)!.consequence, refusalWarning(ticket, after)]
      .filter(Boolean).join(' '),
  }
}

/** Said before confirming that refusing the money takes a live request with it (S45). */
export function refusalWarning(ticket: { not_usable_annuls?: boolean }, payment: TicketPayment | null): string | null {
  return payment === 'not_usable' && ticket.not_usable_annuls
    ? 'Al confirmar, se anula su solicitud y el estudiante pierde su lugar.'
    : null
}

export const AMOUNT_CHOICES: { value: AmountChoice; label: string; consequence: string }[] = [
  { value: 'nuevo', label: 'Se aplica el monto nuevo', consequence: 'El estudiante pasa a deber el monto calculado sin la materia retirada y lo lee así en su pantalla.' },
  { value: 'anterior', label: 'Se mantiene el monto anterior', consequence: 'El estudiante conserva lo que tenía antes del retiro, aunque curse menos materias, y lo lee así en su pantalla.' },
]

export function amountOutcome(amount: AmountChoice | null | undefined): string | null {
  return AMOUNT_CHOICES.find((choice) => choice.value === amount)?.label ?? null
}

const TERM_CONSEQUENCES: Record<TermDecision, string> = {
  release: 'Al cerrarlo se libera su lugar y se le avisa.',
  extend: 'Al cerrarlo conserva su lugar y puede pagar hasta el día que elijas.',
}

export function resolveConsequence(ticket: Pick<FinancialTicket, 'kind'>, decision?: TermDecision | null): string {
  if (ticket.kind === 'ajuste_por_cambio') {
    return 'El estudiante lee qué monto vale. El horario no cambia; si vale el monto nuevo, el comprobante y el QR lo muestran. Una devolución se gestiona con Finanzas, fuera de este sistema.'
  }
  if (ticket.kind === 'documento_vencido') {
    return 'Cerrarlo no libera su lugar ni decide sobre su dinero: para eso usa «Anular» en la solicitud. No se vuelve a abrir por este mismo documento.'
  }
  if (ticket.kind === 'plazo_vencido') {
    return decision ? TERM_CONSEQUENCES[decision] : 'El lugar sigue reservado y el plazo detenido hasta que decidas.'
  }
  if (asksPayment(ticket.kind)) {
    return 'La devolución o el traslado del dinero se hace con Finanzas, fuera de este sistema. Aquí solo queda anotado si ese pago todavía sirve.'
  }
  const accepted = 'La diferencia queda aceptada: el estudiante sigue debiendo lo que muestra su pantalla. La solicitud se envía a Registro cuando eso esté pagado y el documento lo permita.'
  return ticket.kind === 'cobro_faltante' ? `${accepted} Cerrar no carga el cobro: Finanzas todavía debe cargarlo en el portal de pagos.` : accepted
}

export function resolveBlockReason(kind: string, reason: string, payment: TicketPayment | null, term?: TermForm, amount?: AmountChoice | null): string | null {
  const problem = resolveProblem(reason)
  if (problem) return problem
  if (kind === 'ajuste_por_cambio' && !amount) return 'Elige qué monto vale.'
  if (kind === 'plazo_vencido') {
    if (!term?.decision) return 'Elige si liberas el lugar o das más plazo.'
    if (term.decision === 'extend' && (!term.lastDay || term.lastDay < term.today)) return 'Indica hasta qué día puede pagar, desde hoy en adelante.'
    if (term.decision === 'extend' && term.lastDay > lastExtensionDay(term.today)) return `Puedes dar plazo hasta ${MAX_EXTENSION_DAYS} días desde hoy.`
  }
  return asksPayment(kind, term) && !payment ? 'Elige qué pasa con el pago.' : null
}

const PLAN_KINDS: string[] = ['plan_distinto', 'cobro_faltante']

/** The body of the resolve call: only what this ticket takes. `seen`: the mark of what the sheet showed. */
export function resolvePayload(kind: string, reason: string, payment: TicketPayment | null, term?: TermForm, seen?: string, amount?: AmountChoice | null) {
  const decision = kind === 'plazo_vencido' ? term?.decision : null
  const sendsMark = decision === 'release' || MONEY_KINDS.includes(kind) || PLAN_KINDS.includes(kind)
  return {
    reason: reason.trim(),
    ...(decision ? { decision } : {}),
    ...(decision === 'extend' ? { last_day: term!.lastDay } : {}),
    ...(asksPayment(kind, term) && payment ? { payment } : {}),
    ...(sendsMark && seen ? { seen } : {}),
    ...(kind === 'ajuste_por_cambio' && amount ? { amount } : {}),
  }
}

export function decisionText({ decision, extended_until: until }: Pick<FinancialTicket, 'decision' | 'extended_until'>): string | null {
  if (decision === 'release') return 'Registro liberó el lugar'
  return decision === 'extend' && until ? `Registro dio plazo hasta el ${formatDateInBolivia(until)}` : null
}

export function paymentOutcome(payment: TicketPayment | null | undefined): string | null {
  if (!payment) return null
  return payment === 'usable' ? 'El pago quedó disponible para inscribirse' : 'El pago ya no sirve para inscribirse'
}

// ── Filters ──────────────────────────────────────────────────────────────────

export const FINANCIAL_PAGE_SIZE = 25

export interface FinancialFilters {
  status: FinancialTicketStatus | ''
  kind: FinancialTicketKind | ''
  source: TicketSourceType | ''
  /** `me`, `none` or the id of a staff member; empty for everybody. */
  assignee: string
  search: string
  page: number
}

export function emptyFinancialFilters(): FinancialFilters {
  return { status: 'abierto', kind: '', source: '', assignee: '', search: '', page: 1 }
}

export function financialQueryParams(filters: FinancialFilters): Record<string, string | number> {
  const params: Record<string, string | number> = {}
  for (const name of ['status', 'kind', 'source', 'assignee'] as const) if (filters[name]) params[name] = filters[name]
  if (filters.search.trim()) params.search = filters.search.trim()
  return { ...params, page: filters.page, page_size: FINANCIAL_PAGE_SIZE }
}

export function withFinancialFilter(filters: FinancialFilters, patch: Partial<FinancialFilters>): FinancialFilters {
  return { ...filters, page: 1, ...patch }
}

// ── Board (S52) ──────────────────────────────────────────────────────────────

export const FINANCIAL_COLUMNS = ['por_atender', 'en_atencion', 'resuelto'] as const
export type FinancialColumn = (typeof FINANCIAL_COLUMNS)[number]
export const FINANCIAL_COLUMN_LABELS: Record<FinancialColumn, string> = {
  por_atender: 'Por atender', en_atencion: 'En atención', resuelto: 'Resuelto',
}

export function financialColumnOf(ticket: Pick<FinancialTicket, 'status' | 'assignee'>): FinancialColumn {
  if (ticket.status === 'resuelto') return 'resuelto'
  return ticket.assignee ? 'en_atencion' : 'por_atender'
}

/** What a column asks the server for under the page filters; null when no ticket can be in it. */
export function financialColumnFilters(column: FinancialColumn, filters: FinancialFilters): FinancialFilters | null {
  const { assignee } = filters
  const page = 1
  if (column === 'resuelto') return { ...filters, status: 'resuelto', page }
  if (column === 'por_atender') {
    return assignee === '' || assignee === 'none' ? { ...filters, status: 'abierto', assignee: 'none', page } : null
  }
  return assignee === 'none' ? null : { ...filters, status: 'abierto', assignee: assignee || 'any', page }
}

export type FinancialDropAction =
  | { kind: 'none' | 'take' | 'free' | 'close' }
  | { kind: 'refuse'; reason: string }

export function financialDropAction(from: FinancialColumn, to: FinancialColumn): FinancialDropAction {
  if (from === to) return { kind: 'none' }
  if (from === 'resuelto') {
    return { kind: 'refuse', reason: 'El ticket ya está resuelto y no se vuelve a abrir. Ábrelo para ver cómo se cerró o corregir el resultado del pago.' }
  }
  if (to === 'resuelto') return { kind: 'close' }
  return { kind: to === 'en_atencion' ? 'take' : 'free' }
}

/** How long ago the ticket was opened, by calendar days in Bolivia (`today` is YYYY-MM-DD). */
export function ticketAge(openedAt: string, today: string): string {
  const days = Math.round((Date.parse(today) - Date.parse(getTodayInBolivia(parseServerTime(openedAt)))) / 86_400_000)
  if (days <= 0) return 'Hoy'
  return days === 1 ? 'Hace 1 día' : `Hace ${days} días`
}

export type CounterPatch = Pick<FinancialFilters, 'status' | 'kind' | 'assignee'>

/** Whether a counter is the filter in force. The board ignores the status, so only the open counters stand for it. */
export function counterPressed(chip: CounterPatch, filters: FinancialFilters, view: 'board' | 'table'): boolean {
  const status = view === 'table' ? chip.status === filters.status : chip.status === 'abierto'
  return status && chip.kind === filters.kind && chip.assignee === filters.assignee
}
