// What the shared confirmation dialog of the student portal shows (qa-feedback S3). Pure types: the builders live next to the
// data they summarize (reenrollment-view.ts, studentIntensive.ts), so they run under node --test.

/** `primary` for sending, `warning` for a risky step, `danger` for undoing something. */
export type ConfirmTone = 'primary' | 'warning' | 'danger'
/** The glyph of the badge: sending, saving, enrolling or cancelling. */
export type ConfirmIcon = 'send' | 'save' | 'enroll' | 'cancel'

export interface StudentConfirmSummary {
  tone: ConfirmTone
  icon: ConfirmIcon
  title: string
  /** The muted line under the title. */
  description: string
  confirmLabel: string
  /** What the student is about to do, one labelled row each. */
  rows: { label: string; value: string }[]
  /** What happens next. */
  consequence: string
}
