// Pure rules behind the editorial Inicio of the student portal. No React and no alias imports, so they run under node --test.

import { tEs, type MessageKey, type Translate } from '../../../i18n/student/core.ts'

export type RequestStatusValue = 'pendiente' | 'realizada' | 'observada' | 'anulada'

/** Dictionary keys of the steps of the glass request stepper, in order. */
export const REQUEST_STEPS = ['stepper.sent', 'stepper.review', 'stepper.done'] as const satisfies readonly MessageKey[]

export interface RequestFlow {
  /** Index of the current step; REQUEST_STEPS.length means every step is done. */
  current: number
  /** Registro observed the request: the review step is shown as an alert instead of progress. */
  alert: boolean
}

/** Stepper position from the real request status (no request yet means the first step is still to do). */
export function requestFlow(status: RequestStatusValue | null | undefined): RequestFlow {
  if (status === 'pendiente') return { current: 1, alert: false }
  if (status === 'observada') return { current: 1, alert: true }
  if (status === 'realizada') return { current: REQUEST_STEPS.length, alert: false }
  // A cancelled request is back to "not sent": the first step is still to do.
  if (status === 'anulada') return { current: 0, alert: false }
  return { current: 0, alert: false }
}

interface RequestNoteDetails {
  submittedOn?: string
  handledOn?: string | null
  observationLabel?: string | null
  closesOn?: string | null
}

/** The line under each step of the stepper. */
export function requestStepNotes(status: RequestStatusValue | null | undefined, details: RequestNoteDetails = {}, t: Translate = tEs): string[] {
  const lastOpen = details.closesOn ? t('note.openUntil', { date: details.closesOn }) : t('note.confirmedOnApproval')
  if (!status) return [t('note.notSent'), t('note.reviewsOnReceipt'), lastOpen]
  const sent = details.submittedOn ? t('note.sentOn', { date: details.submittedOn }) : t('note.alreadySent')
  if (status === 'observada') {
    return [sent, details.observationLabel ? t('note.observed', { label: details.observationLabel }) : t('note.hasObservation'), t('note.fixIt')]
  }
  if (status === 'anulada') return [t('note.cancelledYou'), t('note.reviewsOnReceipt'), lastOpen]
  if (status === 'realizada') return [sent, t('note.reviewed'), details.handledOn ? t('note.doneOn', { date: details.handledOn }) : t('note.done')]
  return [sent, t('note.reviewing'), t('note.confirmedOnApproval')]
}

export type CareerState = 'done' | 'retake' | 'current' | 'next' | 'pending'

export interface CareerSemester {
  semester: number
  state: CareerState
  /** Short label under the node. */
  label: string
  /** Explanation shown by the InfoTip of the node. */
  tip: string
}

/** Length of the plan when the portal does not know it (Medicina has ten semesters). */
export const DEFAULT_SEMESTERS = 10

interface CareerInput {
  /** Semester the student is attending now. */
  primary: number | null
  /** Semester the student is enrolling in. */
  target: number | null
  /** Semesters that still hold subjects to retake. */
  retake: number[]
}

/** One node per semester: done before the current one, then current, next and pending. */
export function careerSemesters({ primary, target, retake }: CareerInput, t: Translate = tEs): CareerSemester[] {
  const current = primary ?? (target ? target - 1 : null)
  const total = Math.max(DEFAULT_SEMESTERS, primary ?? 0, target ?? 0)
  return Array.from({ length: total }, (_, index) => {
    const semester = index + 1
    // With a target the student is enrolling: the current node is the semester already studied, not «Ahora».
    const enrolling = target !== null && target !== current
    if (current !== null && semester === current) {
      return enrolling
        ? { semester, state: 'current', label: t('career.last'), tip: t('career.tip.last', { n: semester }) }
        : { semester, state: 'current', label: t('career.now'), tip: t('career.tip.current', { n: semester }) }
    }
    if (target !== null && semester === target) {
      return { semester, state: 'next', label: t('career.enrolling'), tip: t('career.tip.target', { n: semester }) }
    }
    if (current !== null && semester < current) {
      return retake.includes(semester)
        ? { semester, state: 'retake', label: t('career.sem', { n: semester }), tip: t('career.tip.retake', { n: semester }) }
        : { semester, state: 'done', label: t('career.sem', { n: semester }), tip: t('career.tip.done', { n: semester }) }
    }
    return { semester, state: 'pending', label: t('career.sem', { n: semester }), tip: t('career.tip.pending', { n: semester }) }
  })
}

/** A profile value, or null when it is empty so the UI can show a styled "Sin dato" instead of a bare dash. */
export function dataValue(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

const toMinutes = (time: string) => {
  const [hours, minutes] = time.split(':')
  return Number(hours) * 60 + Number(minutes)
}

/** The big figure of the "Hoy" sheet: minutes, or whole hours plus the rest. */
export function countdownParts({ state, minutes }: { state: 'in_progress' | 'upcoming'; minutes: number }, t: Translate = tEs): { value: number; unit: string; caption: string } {
  const caption = t(state === 'in_progress' ? 'countdown.untilEnd' : 'countdown.untilStart')
  if (minutes < 60) return { value: minutes, unit: 'min', caption }
  const rest = minutes % 60
  return { value: Math.floor(minutes / 60), unit: rest === 0 ? 'h' : `h ${rest} min`, caption }
}

/** Elapsed share (0-100) of the class in progress; 0 before it starts or when it has no duration. */
export function classProgress({ entry, state, minutes }: { entry: { start_time: string; end_time: string }; state: 'in_progress' | 'upcoming'; minutes: number }): number {
  if (state !== 'in_progress') return 0
  const duration = toMinutes(entry.end_time) - toMinutes(entry.start_time)
  if (duration <= 0) return 0
  return Math.min(100, Math.max(0, Math.round(((duration - minutes) / duration) * 100)))
}

/** Dictionary keys of what each figure of the stats strip means, shown by its InfoTip. */
export const STAT_TIPS = {
  promedio: 'stat.tip.promedio',
  avance: 'stat.tip.avance',
  aprobadas: 'stat.tip.aprobadas',
  cuota: 'stat.tip.cuota',
} as const satisfies Record<string, MessageKey>

/** "Viernes 20 de noviembre" in Bolivia time, for the eyebrow of the hero. */
export function heroDateLabel(now: Date, locale = 'es-BO'): string {
  const label = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/La_Paz' }).format(now)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

// --- Portal notice: the request was observed or completed ---------------------------------------------------------

/** Where the last dismissed notice is remembered; the key changes with the request, so a new change shows again. */
export const NOTICE_STORAGE_KEY = 'student_request_notice_dismissed'

export interface NoticeRequest {
  id: number
  status: RequestStatusValue
  handled_at: string | null
  term_code: string
  observation_reason?: string | null
  observation_label: string | null
  observation_message: string | null
}

export interface RequestNotice {
  key: string
  tone: 'error' | 'success'
  title: string
  message: string
  link: { to: string; label: string }
}

/** Request id + status + handled_at: changes whenever Registro observes, completes or reopens the request. */
export function requestNoticeKey(request: Pick<NoticeRequest, 'id' | 'status' | 'handled_at'> | null | undefined): string | null {
  if (!request || (request.status !== 'observada' && request.status !== 'realizada')) return null
  return `${request.id}:${request.status}:${request.handled_at ?? ''}`
}

/** The notice for an observed or done request, or null when there is none or this exact one was dismissed. */
export function requestNotice(request: NoticeRequest | null | undefined, dismissedKey: string | null, t: Translate = tEs): RequestNotice | null {
  const key = requestNoticeKey(request)
  if (!request || key === null || key === dismissedKey) return null
  if (request.status === 'observada') {
    return {
      key, tone: 'error',
      title: request.observation_reason === 'otro'
        ? t('notice.observedTitleOther')
        : t('notice.observedTitle', { label: request.observation_label ?? '' }),
      message: t('notice.observedMessage', { message: request.observation_message ?? '' }).trim(),
      link: { to: '/estudiante/rematricula', label: t('notice.goReenroll') },
    }
  }
  return {
    key, tone: 'success',
    title: t('notice.doneTitle', { term: request.term_code }),
    message: t('notice.doneMessage'),
    link: { to: '/estudiante/horario', label: t('nav.schedule') },
  }
}

interface NoticeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The dismissed key kept in storage; a missing or blocked storage means nothing was dismissed. */
export function readDismissedNotice(storage: NoticeStorage | undefined): string | null {
  try {
    return storage?.getItem(NOTICE_STORAGE_KEY) ?? null
  } catch {
    return null
  }
}

export function dismissNotice(storage: NoticeStorage | undefined, key: string): void {
  try {
    storage?.setItem(NOTICE_STORAGE_KEY, key)
  } catch {
    // Storage full or blocked: the notice just shows again next time.
  }
}
