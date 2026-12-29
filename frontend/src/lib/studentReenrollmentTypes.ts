// Student-side payload types: what the student API sends beyond the shared re-enrollment types.

import type { Eligibility, ObservationReason, ReenrollmentPlans, ReenrollmentRequest, ReenrollmentWindow, RequestStatusValue } from './reenrollmentState.ts'

/** A choice that waits for its payment is only visible to its student. */
export type StudentRequestStatus = 'por_pagar' | RequestStatusValue
export type StudentObservationReason = ObservationReason

/** A charge every student pays besides the plans (the carnet universitario). */
export interface ChargeLine {
  code: string
  label: string
  amount: number
  cuotas: number
  total: number
}

/** What is paid first: cuota 1 of each plan and of each charge. */
export interface FirstPayment {
  amount: number
  source?: string
  lines: { label: string; amount: number }[]
}

export interface ToPayLine {
  label: string
  amount: number
  state: 'pending' | 'paid'
  /** `report`: what the payment report demands besides the choice (rotación, an overdue cuota). */
  source: 'choice' | 'report'
}

/** What the choice still owes; `amount` sums the pending lines. While Finance reviews the payment there is none at all. */
export interface ToPay {
  amount: number
  lines: ToPayLine[]
  complete: boolean
}

/** The reservation of a waiting choice; `term_ends_on` is null while the term is stopped. */
export interface Seat {
  term_ends_on: string | null
  paused: boolean
  /** The last day passed without everything paid; the seat waits for a complete report to be released. */
  term_over?: boolean
  payment_deadline: string
  first_payment: FirstPayment | null
}

export type StudentWindow = ReenrollmentWindow & {
  seat_days?: number
  payment_days?: number
  payment_deadline?: string
}

/** Where the student is (`step`) and what can be done now. Values a newer server sends must not break the page. */
export interface StudentGates {
  /** A lapsed document holds a paid request: the student has to upload it (`subir`) or Registro reviews the new one. */
  document_lapsed?: 'subir' | 'revision' | null
  is_foreign: boolean
  migration_regularizado?: boolean | null
  document_status?: string
  step?: string
  can_edit?: boolean
  can_cancel?: boolean
  /** A payment of the choice is in the last report: it can no longer change nor be cancelled by the student. */
  payment_registered?: boolean
}

/** The eligibility of the student API: besides the shared fields it states the most subjects one request holds. */
export type StudentEligibility = Eligibility & {
  /** Regular + recursado + pendiente subjects a request can hold; absent from servers before the limit. */
  max_subjects?: number
}

/** The last time Registro moved the student to another main group (the request keeps the latest change only). */
export interface GroupChange {
  from_code: string
  to_code: string
  /** Shift code of the new group (M, T, N or a special one). */
  to_shift: string
  /** Why Registro changed it (the observation it wrote). */
  reason: string
  /** When it happened (UTC, with or without a zone suffix). */
  changed_at: string
}

/** The request of the student API: `receipt_available` is true only once Registro completed it; `group_change` only after Registro changed the main group. */
export type StudentReenrollmentRequest = Omit<ReenrollmentRequest, 'status' | 'observation_reason' | 'snapshot'> & {
  status: StudentRequestStatus
  observation_reason: StudentObservationReason | null
  snapshot: ReenrollmentRequest['snapshot'] & { first_payment?: FirstPayment | null; charges?: ChargeLine[] }
  /** Only while the choice waits for its payment. */
  seat?: Seat | null
  /** Why the seat was released, in the student's language; only when it was released for lack of payment, never when the student cancelled. */
  seat_released?: string | null
  /** What to tell the student about an annulment by Registro, or why they cannot choose again; never the reason. */
  annulled_notice?: string | null
  receipt_available?: boolean
  group_change?: GroupChange | null
}

export interface VerifiedSubject {
  code: string | null
  name: string
}

/** The answer of the public verification endpoint for a receipt that is valid and still current. */
export interface ReceiptVerificationPayload {
  valid: true
  term: string
  student: { full_name: string; document_number: string }
  target_semester: number
  main_group: { code: string; shift: string } | null
  /** When Registro completed the request (UTC, with or without a zone suffix). */
  completed_at: string | null
  subjects: { regular: VerifiedSubject[]; recursado: VerifiedSubject[]; pendiente: VerifiedSubject[] }
  plans: ReenrollmentPlans
  verification_code: string
  /** The last completed change of the request (UTC); absent from servers before the changes. */
  changed_at?: string | null
  changed_after_print?: boolean
}

/** A 404 of the endpoint: the receipt is not valid or no longer current (the server never says which). */
export interface ReceiptVerificationInvalid {
  valid: false
}

export type ReceiptVerificationResult = ReceiptVerificationPayload | ReceiptVerificationInvalid
