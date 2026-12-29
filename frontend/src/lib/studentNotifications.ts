// Which icon a student notice gets. Pure: runs under node --test.

export type NotificationKind = 'saved' | 'review' | 'payment' | 'sent' | 'released' | 'deadline' | 'confirmed' | 'document' | 'observed' | 'general'

const KINDS: Record<string, NotificationKind> = {
  reenrollment_choice_saved: 'saved',
  reenrollment_plan_review: 'review',
  reenrollment_plan_ready: 'payment',
  reenrollment_term_review: 'review',
  reenrollment_term_extended: 'payment',
  reenrollment_request_sent: 'sent',
  reenrollment_seat_released: 'released',
  reenrollment_document_lapsed: 'document',
  intensive_document_lapsed: 'document',
  reenrollment_term_ending: 'deadline',
  reenrollment_observed: 'observed',
  reenrollment_annulled: 'released',
  reenrollment_restored: 'confirmed',
  reenrollment_change_received: 'saved',
  reenrollment_change_completed: 'confirmed',
  reenrollment_change_rejected: 'observed',
  intensive_course_covered: 'review',
  intensive_course_confirmed: 'confirmed',
  intensive_enrollment_paid: 'sent',
  intensive_request_expired: 'released',
  intensive_request_annulled: 'released',
  intensive_course_cancelled: 'released',
  support_answered: 'sent',
  support_closed: 'confirmed',
  migration_document_approved: 'document',
  migration_document_rejected: 'document',
  migration_document_reopened: 'document',
}

export function notificationKind(type: string | undefined): NotificationKind {
  return KINDS[type ?? ''] ?? 'general'
}
