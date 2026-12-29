// Pure rules of the staff side of support. Runs under node --test.
import type { CategoryKey, SupportMessage, TicketStatus } from './support.ts'

export type TicketSource = 'portal' | 'public'
export type AccountState = 'never_entered' | 'pending' | 'active' | 'disabled'

export interface SupportStudent {
  id: number
  full_name: string
  document_number: string
  phone?: string | null
  account_state?: AccountState | null
}

export interface PublicRequester {
  document_number: string
  name: string
  contact?: string | null
}

export interface StaffTicketRow {
  id: number
  category: { id: number; name: string }
  subject: string
  status: TicketStatus
  source: TicketSource
  created_at: string
  updated_at: string
  assignee: { id: number; full_name: string } | null
  student: SupportStudent | null
  public: PublicRequester | null
  last_message_id: number | null
}

export interface StaffTicketPage {
  items: StaffTicketRow[]
  total: number
  page: number
  page_size: number
}

export interface TicketEntry {
  id: number
  kind?: string
  actor_name: string | null
  message: string | null
  created_at: string
}

export interface StaffTicket extends StaffTicketRow {
  messages: SupportMessage[]
  identity_confirmed: { by: string; at: string } | null
  events: TicketEntry[]
  notes: TicketEntry[]
}

export const SUPPORT_COLUMNS: TicketStatus[] = ['nuevo', 'en_atencion', 'esperando', 'resuelto']
export const STATUS_LABELS: Record<TicketStatus, string> = {
  nuevo: 'Nuevo', en_atencion: 'En atención', esperando: 'Esperando al estudiante', resuelto: 'Resuelto',
}

/** A drop on «Esperando» or «Resuelto» opens the ticket, because the student has to read something (H5). */
export function supportDropAction(from: TicketStatus, to: TicketStatus): 'none' | 'open' | 'nuevo' | 'en_atencion' {
  if (from === to) return 'none'
  return to === 'nuevo' || to === 'en_atencion' ? to : 'open'
}

export interface SupportFilters {
  status: '' | TicketStatus
  categoryId: string
  assignee: string
  source: '' | TicketSource
  search: string
  page: number
}

export function emptySupportFilters(): SupportFilters {
  return { status: '', categoryId: '', assignee: '', source: '', search: '', page: 1 }
}

export function supportQueryParams({ status, categoryId, assignee, source, search, page }: SupportFilters) {
  return {
    ...(status ? { status } : {}),
    ...(categoryId ? { category_id: Number(categoryId) } : {}),
    ...(assignee ? { assignee } : {}),
    ...(source ? { source } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
    page,
  }
}

export function supportColumnFilters(column: TicketStatus, filters: SupportFilters): SupportFilters {
  return { ...filters, status: column, page: 1 }
}

/** Who asks. A ticket of the login screen keeps what the person wrote apart, as not verified (H11). */
export function requesterOf({ source, student, public: written }: Pick<StaffTicketRow, 'source' | 'student' | 'public'>) {
  if (source === 'public') return { name: written?.name ?? '—', document: written?.document_number ?? '—', unverified: true }
  return { name: student?.full_name ?? '—', document: student?.document_number ?? '—', unverified: false }
}

export type IdentityState = 'hidden' | 'unknown' | 'never_entered' | 'disabled' | 'resolved' | 'no_phone' | 'to_confirm' | 'confirmed'

/** What the sheet offers to whoever asked from the login screen; the reset is only for `to_confirm` and `confirmed`. */
export function identityState(ticket: {
  source: TicketSource
  status: TicketStatus
  student: Pick<SupportStudent, 'phone' | 'account_state'> | null
  identity_confirmed: { by: string; at: string } | null
}): IdentityState {
  if (ticket.source !== 'public') return 'hidden'
  if (!ticket.student) return 'unknown'
  const { account_state: account, phone } = ticket.student
  if (account === 'never_entered' || account === 'disabled') return account
  if (ticket.status === 'resuelto') return 'resolved'
  if (ticket.identity_confirmed) return 'confirmed'
  return phone?.trim() ? 'to_confirm' : 'no_phone'
}

const EVENT_TEXTS: Record<string, (detail: string) => string> = {
  opened: () => 'Se abrió la consulta',
  replied: () => 'Respondió quien consulta',
  reopened: () => 'Se reabrió con una respuesta',
  answered: () => 'Respondió',
  resolved: () => 'Respondió y resolvió',
  closed: () => 'Se cerró sola por falta de respuesta',
  moved: (status) => `Pasó a «${STATUS_LABELS[status as TicketStatus] ?? status}»`,
  assigned: (name) => `Quedó a cargo de ${name}`,
  unassigned: (name) => `Quedó sin responsable (antes: ${name})`,
  identity_confirmed: () => 'Confirmó la identidad llamando al teléfono registrado',
  access_reset: () => 'Restableció el acceso a la fecha de nacimiento',
}

/** A line of the history. The API sends a kind and, for some, a status or a name: never shown as they are. */
export function eventText({ kind, message }: Pick<TicketEntry, 'kind' | 'message'>): string {
  return EVENT_TEXTS[kind ?? '']?.(message ?? '') ?? 'Movimiento de la consulta'
}

/** The API takes at most this many in one group. */
export const BULK_LIMIT = 100

type GroupRow = Pick<StaffTicketRow, 'id' | 'source' | 'status' | 'last_message_id'>

export function canResolveInGroup(row: Pick<GroupRow, 'source' | 'status'>): boolean {
  return row.source === 'public' && row.status !== 'resuelto'
}

/** The chosen ones, each with the last message the table showed when it was chosen. */
export function selectForGroup(chosen: ReadonlyMap<number, number>, rows: GroupRow[], checked: boolean): Map<number, number> {
  const next = new Map(chosen)
  for (const row of rows) {
    if (!checked) next.delete(row.id)
    else if (canResolveInGroup(row) && !next.has(row.id) && next.size < BULK_LIMIT) next.set(row.id, row.last_message_id ?? 0)
  }
  return next
}

export interface GroupResult {
  resolved: number[]
  refused: { id: number; detail: string }[]
}

export interface AdminCategory {
  id: number
  key: CategoryKey | null
  name: string
  name_pt: string | null
  sort_order: number
  is_active: boolean
}

export interface AdminAnswer {
  id: number
  category_id: number
  question: string
  answer: string
  question_pt: string | null
  answer_pt: string | null
  sort_order: number
  is_active: boolean
}

export interface CategoryForm {
  name: string
  name_pt: string
  sort_order: string
  is_active: boolean
}

export interface AnswerForm {
  category_id: string
  question: string
  answer: string
  question_pt: string
  answer_pt: string
  sort_order: string
  is_active: boolean
}

/** The login screen depends on the access category, so it stays active. */
export function canSwitchOff(category: { key: CategoryKey | null } | null): boolean {
  return category?.key !== 'access'
}

/** Without a Portuguese text the Spanish one is shown (H8). */
export function inLanguage(lang: 'es' | 'pt-BR', spanish: string, portuguese: string | null): string {
  return lang === 'pt-BR' && portuguese?.trim() ? portuguese : spanish
}

export function byOrder<Item extends { id: number; sort_order: number }>(items: Item[]): Item[] {
  return [...items].sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
}

const orNull = (text: string) => text.trim() || null

export function categoryPayload({ name, name_pt, sort_order, is_active }: CategoryForm) {
  return { name: name.trim(), name_pt: orNull(name_pt), sort_order: Number(sort_order) || 0, is_active }
}

export function answerPayload({ category_id, question, answer, question_pt, answer_pt, sort_order, is_active }: AnswerForm) {
  return {
    category_id: Number(category_id), question: question.trim(), answer: answer.trim(),
    question_pt: orNull(question_pt), answer_pt: orNull(answer_pt), sort_order: Number(sort_order) || 0, is_active,
  }
}

export function answerProblem({ category_id, question, answer }: AnswerForm): string | null {
  if (!category_id) return 'Elige la categoría.'
  return question.trim() && answer.trim() ? null : 'Escribe la pregunta y la respuesta en español.'
}
