// Pure helpers behind the student Inicio: today's next class (in Bolivia time) and small display rules.

import { tEs, type Translate } from '../i18n/student/core.ts'
import type { SubmissionLike } from '../components/student/reenrollment/reenrollment-view.ts'
import { formatDateInBolivia } from './boliviaDates.ts'
import { formatExpiry } from './migrationDocumentsState.ts'
import { latestSubmission, rejectionReason } from './migrationSubmissions.ts'
import type { PeriodAverage } from './studentHistorySummary.ts'
import type { ScheduleEntry } from './studentScheduleState.ts'
import type { StudentGates, ToPay } from './studentReenrollmentTypes.ts'
import { costsNothing, hasPaidMoney, reviewMessage, termOverText, waitingPayment, type WaitingPaymentInput } from './studentSteps.ts'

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

export interface HomeHeroInput {
  window: { is_open: boolean; term_code: string; ends_on: string } | null | undefined
  request: (NonNullable<WaitingPaymentInput['request']> & { observation_reason?: string | null; observation_label?: string | null }) | null
  gates?: StudentGates
  financial_status?: string
  financial_message?: string | null
  to_pay?: ToPay | null
}

export interface HomeHero {
  /** One line with **bold** marks (RichText). */
  lead: string
  cta: { label: string; to: string }
}

const REENROLL = '/estudiante/rematricula'
const SCHEDULE = '/estudiante/horario'

/** A waiting choice: what to pay and until when, or why not yet. */
function waitingHero(input: HomeHeroInput, term: string, t: Translate): HomeHero {
  const gates = input.gates ?? { is_foreign: false }
  const due = waitingPayment({
    window: input.window ?? null, request: input.request, gates, to_pay: input.to_pay,
    financial_status: input.financial_status, financial_message: input.financial_message ?? null,
  }, t)
  const view = (key: 'cta.upload' | 'cta.pay' | 'cta.view') => ({ label: t(key), to: REENROLL })
  if (gates.step === 'revision_pago' || input.financial_status === 'en_revision') {
    const message = input.financial_message
    const cta = view(gates.document_lapsed === 'subir' ? 'cta.upload' : 'cta.view')
    return { lead: message ? t('home.hero.review', { term, message }) : t('home.hero.hold', { term }), cta }
  }
  const over = termOverText(input.request?.seat, t)
  if (over) return { lead: t('home.hero.review', { term, message: over }), cta: view('cta.view') }
  if (gates.step === 'documento') {
    if (due?.tone === 'paid' && gates.document_status === 'en_revision') return { lead: t('home.hero.paidDocument', { term }), cta: view('cta.view') }
    return gates.is_foreign && gates.document_status === 'en_revision'
      ? { lead: t('home.hero.holdDocument', { term }), cta: view('cta.view') }
      : { lead: t('home.hero.uploadAgain', { term }), cta: view('cta.upload') }
  }
  if (due?.tone === 'paid') {
    const free = input.to_pay ? costsNothing(input.to_pay) : false
    return { lead: t(free ? 'home.hero.free' : 'home.hero.paid', { term }), cta: view('cta.view') }
  }
  const partly = input.to_pay ? hasPaidMoney(input.to_pay) : false
  const lead = due?.amount && due.lastDay
    ? t(partly ? 'home.hero.part' : 'home.hero.due', { term, amount: due.amount, date: due.lastDay })
    : t('home.hero.dueOpen', { term })
  return { lead, cta: view('cta.pay') }
}

/** No document that lets the student choose: missing, rejected with its reason, or expired. */
function documentHero(gates: StudentGates, submissions: SubmissionLike[], term: string, t: Translate): HomeHero {
  const cta = { label: t('cta.upload'), to: REENROLL }
  const latest = latestSubmission(submissions)
  if (gates.document_status === 'rechazado') {
    return { lead: t('home.hero.docRejected', { term, reason: rejectionReason(latest ?? {}, t) }), cta }
  }
  const missing = t(gates.is_foreign ? 'home.hero.migMissing' : 'home.hero.cedMissing', { term })
  const expiredOn = gates.document_status === 'vencido' ? latest?.expires_on : null
  return { lead: expiredOn ? `${t('mig.status.expired', { date: formatExpiry(expiredOn) })} ${missing}` : missing, cta }
}

/**
 * Hero lead and main button of Home from the same `gates.step` as the re-enrollment page, so Home never asks for a step
 * that is not the next one.
 */
export function homeHero(input: HomeHeroInput, submissions: SubmissionLike[] = [], t: Translate = tEs): HomeHero {
  const { window, request, gates } = input
  const term = window?.term_code ?? ''
  const view = (label: string, to = REENROLL) => ({ label, to })
  if (request?.status === 'realizada') return { lead: t('home.hero.done', { term }), cta: view(t('cta.schedule'), SCHEDULE) }
  if (!window) return { lead: t('home.noWindow'), cta: view(t('cta.view')) }
  if (request?.status === 'observada') {
    // «Otro» tells nothing: without a label the lead just says the request has an observation.
    const lead = request.observation_label && request.observation_reason !== 'otro'
      ? t('home.hero.observed', { term, label: request.observation_label })
      : t('home.hero.observedNoLabel', { term })
    return { lead, cta: view(t(window.is_open ? 'cta.fix' : 'cta.view')) }
  }
  if (request?.status === 'pendiente') return { lead: t('home.hero.sent', { term }), cta: view(t(window.is_open ? 'cta.edit' : 'cta.view')) }
  if (request?.status === 'por_pagar') return waitingHero(input, term, t)
  if (request && request.status !== 'anulada') return { lead: t('home.hero.unknown', { term }), cta: view(t('cta.view')) }

  if (gates?.step === 'anulada') return { lead: t('home.hero.annulled', { term }), cta: view(t('cta.view')) }
  const hero = gates?.step === 'documento' ? documentHero(gates, submissions, term, t)
    : !window.is_open || gates?.step === 'cerrada' ? { lead: t('home.hero.closedNone', { term }), cta: view(t('cta.view')) }
      : { lead: t('home.hero.choose', { term, date: formatDateInBolivia(window.ends_on) }), cta: view(t('cta.choose')) }
  // Nothing saved yet: the next step stays, followed by why nothing should be paid.
  const review = reviewMessage(input, t)
  return review ? { ...hero, lead: `${hero.lead} ${review}` } : hero
}
