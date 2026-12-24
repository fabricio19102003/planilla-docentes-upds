// Pure helpers behind the student Inicio: today's next class (in Bolivia time) and small display rules.

import { tEs, type Translate } from '../i18n/student/core.ts'
import { enablementSteps, type EnablementView, type RequestStatus, type SubmissionLike } from '../components/student/reenrollment/reenrollment-view.ts'
import { requestStatusView } from '../components/student/status.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatExpiry } from './migrationDocumentsState.ts'
import { latestSubmission, rejectionReason } from './migrationSubmissions.ts'
import type { ObservationReason } from './reenrollmentState.ts'
import type { PeriodAverage } from './studentHistorySummary.ts'
import type { ScheduleEntry } from './studentScheduleState.ts'

const BOLIVIA_TIME_ZONE = 'America/La_Paz'

const clockFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: BOLIVIA_TIME_ZONE,
})

/** Lowercase English weekday (the backend value) and minutes since midnight, both in America/La_Paz. */
export function boliviaClock(now: Date): { weekday: string; minutes: number } {
  const parts = clockFormatter.formatToParts(now)
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? ''
  return { weekday: part('weekday').toLowerCase(), minutes: Number(part('hour')) * 60 + Number(part('minute')) }
}

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':')
  return Number(hours) * 60 + Number(minutes)
}

export interface TodayClass {
  entry: ScheduleEntry
  state: 'in_progress' | 'upcoming'
  /** Minutes until it starts (upcoming) or until it ends (in progress). */
  minutes: number
}

export interface TodayClasses {
  next: TodayClass | null
  /** The classes of today after `next`, in time order. */
  later: ScheduleEntry[]
  /** Classes scheduled for today, finished or not. */
  total: number
}

/** The class in progress or the next one today, ignoring publications that have not taken effect yet. */
export function nextClassToday(entries: ScheduleEntry[], now: Date): TodayClasses {
  const clock = boliviaClock(now)
  const today = entries
    .filter((entry) => !entry.is_upcoming && entry.weekday === clock.weekday)
    .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time) || toMinutes(a.end_time) - toMinutes(b.end_time))
  // A class is over at its end time.
  const index = today.findIndex((entry) => toMinutes(entry.end_time) > clock.minutes)
  if (index === -1) return { next: null, later: [], total: today.length }
  const entry = today[index]
  const started = toMinutes(entry.start_time) <= clock.minutes
  return {
    next: started
      ? { entry, state: 'in_progress', minutes: toMinutes(entry.end_time) - clock.minutes }
      : { entry, state: 'upcoming', minutes: toMinutes(entry.start_time) - clock.minutes },
    later: today.slice(index + 1),
    total: today.length,
  }
}

export function countdownLabel({ state, minutes }: Pick<TodayClass, 'state' | 'minutes'>, t: Translate = tEs): string {
  if (state === 'in_progress') return t('countdown.inProgress')
  if (minutes < 60) return t('countdown.min', { n: minutes })
  const rest = minutes % 60
  return rest === 0 ? t('countdown.h', { n: minutes / 60 }) : t('countdown.hm', { h: Math.floor(minutes / 60), m: rest })
}

/** es-BO decimal: comma, only the decimals the value has, at most two («63,67», «40,8», «74»); a dash when there is none. */
export function formatDecimal(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return String(Number(value.toFixed(2))).replace('.', ',')
}

/** The big Promedio of Home: the average of the concluded period that defines the scholarship, with its own decimals. */
export function averageFigure(period: PeriodAverage | null | undefined): { value: number; decimals: number; term: string } | null {
  if (!period) return null
  const value = Number(period.average.toFixed(2))
  const decimals = Number.isInteger(value) ? 0 : Number.isInteger(value * 10) ? 1 : 2
  return { value, decimals, term: period.term_code }
}

/** The «Hoy» card only makes sense with a published schedule; while it loads the skeleton shows. */
export function showTodaySheet(view: { entries: unknown[] } | null | undefined): boolean {
  return !view || view.entries.length > 0
}

export interface HomeHeroInput extends EnablementView {
  window: { is_open: boolean; term_code: string; ends_on: string } | null | undefined
  request: { status: RequestStatus; observation_reason?: ObservationReason | null; observation_label?: string | null } | null
}

export interface HomeHero {
  /** One line with **bold** marks (RichText). */
  lead: string
  cta: { label: string; to: string }
}

const REENROLL = '/estudiante/rematricula'
const SCHEDULE = '/estudiante/horario'

/**
 * Hero lead and main button of Home from the same enablement steps as the re-enrollment page (migration document,
 * payment, request), so Home never offers «Solicitar rematrícula» while a previous step is missing.
 */
export function homeHero(input: HomeHeroInput, submissions: SubmissionLike[] = [], t: Translate = tEs): HomeHero {
  const { window, request } = input
  const term = window?.term_code ?? ''
  const view = (label: string, to = REENROLL) => ({ label, to })
  if (request?.status === 'realizada') return { lead: t('home.hero.done', { term }), cta: view(t('cta.schedule'), SCHEDULE) }
  if (!window) return { lead: t('home.noWindow'), cta: view(t('cta.view')) }
  const state = t(window.is_open ? 'home.open' : 'home.closed')
  const closes = window.is_open ? t('home.closes', { date: formatDateInBolivia(window.ends_on) }) : ''
  if (request?.status === 'observada') {
    // «Otro» tells nothing: without a label the lead just says the request has an observation.
    const lead = request.observation_label && request.observation_reason !== 'otro'
      ? t('home.hero.observed', { term, label: request.observation_label })
      : t('home.hero.observedNoLabel', { term })
    return { lead, cta: view(t(window.is_open ? 'cta.fix' : 'cta.view')) }
  }
  if (request?.status === 'pendiente') {
    // Same name as the re-enrollment page (shared status helper).
    const status = requestStatusView(request.status, t).label.toLowerCase()
    return { lead: t('home.sent', { term, state, status, closes }), cta: view(t(window.is_open ? 'cta.edit' : 'cta.view')) }
  }
  if (!window.is_open) return { lead: t('home.hero.closedNone', { term }), cta: view(t('cta.view')) }

  // Open window and no live request (none or cancelled): the first step still missing decides.
  const enablement = enablementSteps(input, submissions, t)
  const step = enablement.steps.find((item) => item.state === 'current')
  if (step?.key === 'migration') {
    if (submissions.some((item) => item.status === 'en_revision')) return { lead: t('home.hero.migReview', { term }), cta: view(t('cta.view')) }
    const latest = latestSubmission(submissions)
    if (latest?.status === 'rechazado') {
      return { lead: t('home.hero.migRejected', { term, reason: rejectionReason(latest, t) }), cta: view(t('cta.upload')) }
    }
    const missing = t('home.hero.migMissing', { term })
    // Not cleared with an approval that has an expiry date: it expired.
    const lead = latest?.expires_on ? `${t('mig.status.expired', { date: formatExpiry(latest.expires_on) })} ${missing}` : missing
    return { lead, cta: view(t('cta.upload')) }
  }
  if (step?.key === 'payment') {
    return input.payment?.status === 'no_al_dia'
      ? { lead: t('home.hero.payPending', { term }), cta: view(t('cta.pay')) }
      : { lead: t('home.hero.payUnknown', { term }), cta: view(t('cta.view')) }
  }
  return { lead: t('home.hero.choose', { term, date: formatDateInBolivia(window.ends_on) }), cta: view(t('cta.choose')) }
}
