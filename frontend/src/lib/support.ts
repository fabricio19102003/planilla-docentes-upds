// Pure rules of the support tickets, shared by the student portal, the login screen and staff. Runs under node --test.

export type TicketStatus = 'nuevo' | 'en_atencion' | 'esperando' | 'resuelto'
export type CategoryKey = 'access' | 'documents' | 'academic' | 'payments'
export type MessageFrom = 'student' | 'staff' | 'system'

export interface SupportAnswer {
  id: number
  question: string
  answer: string
}

export interface SupportCategory {
  id: number
  key: CategoryKey | null
  name: string
  answers: SupportAnswer[]
}

export interface SupportAttachment {
  id: number
  name: string
  content_type: string
  size_bytes: number
}

export interface SupportMessage {
  id?: number
  from: MessageFrom
  author_name?: string | null
  body: string
  created_at: string
  attachments?: SupportAttachment[]
}

export interface TicketRow {
  id: number
  category: { id: number; name: string }
  subject: string
  status: TicketStatus
  updated_at: string
  unread: boolean
}

export interface Ticket extends TicketRow {
  created_at: string
  can_reply: boolean
  can_reopen: boolean
  messages: SupportMessage[]
}

export interface PublicTicket {
  status: TicketStatus
  created_at: string
  can_reply: boolean
  messages: SupportMessage[]
}

// The API stays the authority; these keep the fields from sending what it would refuse.
export const SUPPORT_SUBJECT_MAX = 120
export const SUPPORT_BODY_MAX = 4000

export const HELP_PATH = '/estudiante/ayuda'
/** Query parameter of the login screen that shows «No puedo entrar». */
export const LOGIN_HELP_PARAM = 'ayuda'

const STATUS_TONES = { nuevo: 'info', en_atencion: 'neutral', esperando: 'warn', resuelto: 'ok' } as const

export function ticketStatusTone(status: TicketStatus) {
  return STATUS_TONES[status]
}

/** The category a contextual link asks for, by its key: staff may rename categories, so a name never counts. */
export function categoryForTopic<Category extends { key: CategoryKey | null }>(categories: Category[], topic: string | null): Category | null {
  return categories.find((category) => category.key !== null && category.key === topic) ?? null
}

export function helpPath(topic?: CategoryKey): string {
  return topic ? `${HELP_PATH}?nueva=${topic}` : HELP_PATH
}

export function studentNoticePath(ticketId: number): string {
  return `${HELP_PATH}?ticket=${ticketId}`
}

export function isAccessCategory(category: { key: CategoryKey | null }): boolean {
  return category.key === 'access'
}

export interface TicketDraft {
  categoryId: number | null
  subject: string
  body: string
}

export type DraftProblem = 'category' | 'subject' | 'body'

const fits = (text: string, max: number) => text.trim().length > 0 && text.length <= max

export function draftProblems({ categoryId, subject, body }: TicketDraft): DraftProblem[] {
  const problems: DraftProblem[] = []
  if (categoryId === null) problems.push('category')
  if (!fits(subject, SUPPORT_SUBJECT_MAX)) problems.push('subject')
  if (!fits(body, SUPPORT_BODY_MAX)) problems.push('body')
  return problems
}

export function messageFormData(body: string, files: File[], fields: Record<string, string> = {}): FormData {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.append(name, value)
  form.append('body', body.trim())
  for (const file of files) form.append('files', file)
  return form
}

export function ticketFormData({ categoryId, subject, body }: TicketDraft, files: File[]): FormData {
  return messageFormData(body, files, { category_id: String(categoryId), subject: subject.trim() })
}

/** Tickets still open first; inside each group the order of the API stays. */
export function activeTickets<Row extends { status: TicketStatus }>(rows: Row[]): Row[] {
  return [...rows].sort((a, b) => Number(a.status === 'resuelto') - Number(b.status === 'resuelto'))
}

export interface PublicDraft {
  document: string
  name: string
  contact: string
  body: string
  /** Honeypot: people never see it. */
  website: string
}

export function publicDraftProblems({ document, name, body }: PublicDraft): ('document' | 'name' | 'body')[] {
  const problems: ('document' | 'name' | 'body')[] = []
  if (!document.trim()) problems.push('document')
  if (!name.trim()) problems.push('name')
  if (!fits(body, SUPPORT_BODY_MAX)) problems.push('body')
  return problems
}

export function publicFormData({ document, name, contact, body, website }: PublicDraft) {
  return {
    document_number: document.trim(), name: name.trim(), body: body.trim(), website,
    ...(contact.trim() ? { contact: contact.trim() } : {}),
  }
}

export function publicErrorKind(status: number | undefined): 'wrongCode' | 'limit' | 'failed' {
  if (status === 404) return 'wrongCode'
  return status === 429 ? 'limit' : 'failed'
}
