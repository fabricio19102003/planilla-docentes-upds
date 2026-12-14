// Student-side payload types added by the QA round: what the student API sends beyond the shared re-enrollment types.

import type { Eligibility, ReenrollmentPlans, ReenrollmentRequest } from './reenrollmentState.ts'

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
export type StudentReenrollmentRequest = ReenrollmentRequest & {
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
}

/** A 404 of the endpoint: the receipt is not valid or no longer current (the server never says which). */
export interface ReceiptVerificationInvalid {
  valid: false
}

export type ReceiptVerificationResult = ReceiptVerificationPayload | ReceiptVerificationInvalid
