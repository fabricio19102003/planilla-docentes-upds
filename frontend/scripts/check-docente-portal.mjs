import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  NO_ATTENDANCE_MESSAGE,
  PAID_IN_FULL_NOTICE,
  PROVISIONAL_NOTICE,
  UNREGISTERED_DISCOUNTED_EXPLANATION,
  UNREGISTERED_EXPLANATION,
  attendanceMonthLabel,
  attendanceSectionState,
  attendanceSections,
  showProvisionalNotice,
  timelineNextStep,
  practiceSummaryItems,
  attendanceStatusLabel,
  buildPendingItems,
  corteLabel,
  countRecentlyAnswered,
  deltaSentence,
  formatBs,
  formatDayMonth,
  formatPublishedDate,
  groupPublishedMonths,
  latestPublishedMonth,
  monthInProgress,
  nextAction,
  nextClass,
  normalizeAttendance,
  paymentFormula,
  previousMonthDelta,
  theorySummaryItems,
} from '../src/lib/docentePortal.ts'
import {
  RETENTION_LETTER_PATH,
  docenteNav,
  getActiveGroupLabel,
  getDocenteNavEntries,
  getDocenteNavItems,
  getTitleFromPath,
} from '../src/lib/navigation.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

function item(overrides = {}) {
  return {
    month: 10,
    year: 2026,
    month_name: 'Octubre',
    planilla_type: 'regular',
    published_at: '2026-11-03T10:15:00',
    start_date: '2026-09-21',
    end_date: '2026-10-20',
    excluded_days: [],
    data_status: 'available',
    unavailable_reason: null,
    total_hours: 56,
    rate_per_hour: 60,
    gross_payment: 3360,
    retention_rate: 0.13,
    retention_amount: 436.8,
    admin_adjustment: 120,
    net_payment: 3043.2,
    has_admin_override: true,
    has_retention: true,
    designations: [],
    ...overrides,
  }
}

const september = item({
  month: 9,
  month_name: 'Septiembre',
  published_at: '2026-10-03T09:00:00',
  start_date: '2026-08-21',
  end_date: '2026-09-20',
  admin_adjustment: 0,
  has_admin_override: false,
  net_payment: 2923.2,
})
// Newest first, like the endpoint; October also has a practice entry with its own rate.
const practiceOctober = item({
  planilla_type: 'practice',
  total_hours: 10,
  rate_per_hour: 50,
  gross_payment: 500,
  retention_amount: 0,
  admin_adjustment: 0,
  has_admin_override: false,
  net_payment: 500,
  has_retention: false,
})
const history = [practiceOctober, item(), september]

// ─── S3: latest published month ──────────────────────────────────────────────

test('published months are grouped by month, newest first, merging theory and practice', () => {
  const months = groupPublishedMonths(history)
  assert.deepEqual(months.map((m) => [m.year, m.month, m.monthName]), [[2026, 10, 'Octubre'], [2026, 9, 'Septiembre']])
  const [october] = months
  assert.equal(october.regular.net_payment, 3043.2)
  assert.equal(october.practice.net_payment, 500)
  assert.equal(october.available, true)
  assert.equal(october.hours, 66)
  assert.equal(october.gross, 3860)
  assert.equal(october.retention, 436.8)
  assert.equal(october.net, 3543.2)
  assert.equal(october.publishedAt, '2026-11-03T10:15:00')
})

test('no history yields no latest published month', () => {
  assert.deepEqual(groupPublishedMonths([]), [])
  assert.equal(latestPublishedMonth([]), null)
  assert.equal(latestPublishedMonth(groupPublishedMonths(history)).month, 10)
})

test('months without detail are published but not available, and carry no amounts', () => {
  const [month] = groupPublishedMonths([
    item({ data_status: 'legacy_unavailable', total_hours: null, gross_payment: null, net_payment: null, retention_amount: null }),
  ])
  assert.equal(month.available, false)
  assert.equal(month.net, null)
  assert.equal(paymentFormula(month), null)
  assert.equal(nextAction(month), null)
})

test('the difference against the previous published month is signed and worded in plain Spanish', () => {
  const [october, previous] = groupPublishedMonths([item(), september])
  const delta = previousMonthDelta([october, previous], october)
  assert.equal(delta.diff, 120)
  assert.equal(delta.previous.monthName, 'Septiembre')
  assert.match(deltaSentence(delta), /^Bs 120,00 más que en septiembre$/)
  assert.match(
    deltaSentence({ diff: -62.4, previous: { monthName: 'Agosto' } }),
    /^Bs 62,40 menos que en agosto$/,
  )
  assert.equal(deltaSentence({ diff: 0, previous: { monthName: 'Agosto' } }), 'Igual que en agosto')
  assert.equal(previousMonthDelta([october], october), null)
})

test('amounts are written with the Bolivian decimal comma', () => {
  assert.match(formatBs(3043.2), /^Bs 3\.?043,20$/)
  assert.equal(formatBs(0), 'Bs 0,00')
})

test('the formula uses the returned values: hours × rate = gross − RC-IVA ± adjustment = net', () => {
  const [october] = groupPublishedMonths([item(), september])
  const formula = paymentFormula(october)
  assert.deepEqual(formula.lines, [{ kind: 'regular', hours: 56, rate: 60, gross: 3360 }])
  assert.equal(formula.gross, 3360)
  assert.equal(formula.retention, 436.8)
  assert.equal(formula.retentionPercent, 13)
  assert.equal(formula.adjustment, 120)
  assert.equal(formula.net, 3043.2)
  assert.equal(formula.showRetention, true)
  assert.equal(formula.showAdjustment, true)
})

test('the formula drops RC-IVA and adjustment lines when they are zero, and lists both types when combined', () => {
  const [plain] = groupPublishedMonths([
    item({ retention_amount: 0, retention_rate: 0, admin_adjustment: 0, has_admin_override: false, net_payment: 3360, has_retention: false }),
  ])
  const plainFormula = paymentFormula(plain)
  assert.equal(plainFormula.showRetention, false)
  assert.equal(plainFormula.showAdjustment, false)
  assert.equal(plainFormula.net, 3360)

  const [combined] = groupPublishedMonths(history)
  const formula = paymentFormula(combined)
  assert.deepEqual(formula.lines.map((line) => [line.kind, line.hours, line.rate, line.gross]), [
    ['regular', 56, 60, 3360],
    ['practice', 10, 50, 500],
  ])
  assert.equal(formula.net, 3543.2)
})

test('the adjustment is whatever closes the arithmetic, so the printed line always adds up', () => {
  const [month] = groupPublishedMonths([item({ admin_adjustment: 999, net_payment: 3043.2 })])
  const formula = paymentFormula(month)
  assert.equal(Math.round((formula.gross - formula.retention + formula.adjustment) * 100), Math.round(formula.net * 100))
})

test('teachers with retention sign a letter; the others invoice', () => {
  const [october] = groupPublishedMonths([item(), september])
  const action = nextAction(october)
  assert.equal(action.kind, 'retention_letter')
  assert.equal(action.to, RETENTION_LETTER_PATH)
  assert.equal(action.cta, 'Generar carta de retención')
  assert.match(action.step, /octubre/)

  const [invoicing] = groupPublishedMonths([
    item({ retention_amount: 0, has_retention: false, admin_adjustment: 0, has_admin_override: false, net_payment: 3360 }),
  ])
  const invoice = nextAction(invoicing)
  assert.equal(invoice.kind, 'invoice')
  assert.equal(invoice.to, null)
  assert.equal(invoice.amount, 3360)
})

// ─── S3: month in progress ───────────────────────────────────────────────────

test('the month in progress is open until the 20th, then waits for publication', () => {
  const published = groupPublishedMonths([item(), september])
  const open = monthInProgress('2026-11-12', published, false)
  assert.equal(open.state, 'open')
  assert.equal(open.label, 'Noviembre: corte abierto hasta el 20/Nov')

  const closed = monthInProgress('2026-11-25', published, false)
  assert.equal(closed.state, 'closed')
  assert.equal(closed.label, 'Noviembre: corte cerrado el 20/Nov, falta que se publique')
})

test('the month in progress reads as published when /billing/current answers or history lists it', () => {
  const published = groupPublishedMonths([item(), september])
  assert.deepEqual(monthInProgress('2026-10-25', published, true), {
    state: 'published',
    month: 10,
    year: 2026,
    label: 'Octubre: publicada',
  })
  assert.equal(monthInProgress('2026-10-25', published, false).state, 'published')
})

// ─── dates ───────────────────────────────────────────────────────────────────

test('short dates and the corte are written day/month', () => {
  assert.equal(formatDayMonth('2026-11-03'), '3/Nov')
  assert.equal(formatDayMonth('2026-12-21'), '21/Dic')
  assert.equal(formatDayMonth(null), '—')
  assert.equal(corteLabel('2026-09-21', '2026-10-20'), '21/Sep al 20/Oct')
  assert.equal(corteLabel(null, null), null)
})

test('the publication date keeps the day the server stored, with or without a timezone', () => {
  assert.equal(formatPublishedDate('2026-11-03T10:15:00'), '3/Nov')
  assert.equal(formatPublishedDate('2026-11-03T14:15:00Z'), '3/Nov')
  assert.equal(formatPublishedDate(null), null)
  assert.equal(formatPublishedDate('not a date'), null)
})

// ─── S5: attendance ──────────────────────────────────────────────────────────

const rawAttendance = {
  month: 11,
  year: 2026,
  month_name: 'Noviembre',
  provisional: true,
  processed: true,
  corte_start: '2026-10-21',
  corte_end: '2026-11-20',
  theory: {
    processed: true,
    provisional: true,
    summary: { scheduled: 4, attended: 2, late: 1, late_minutes: 12, no_exit: 0, absent: 1, paid_hours: 6 },
    records: [
      {
        date: '2026-11-03', scheduled_start: '08:00', scheduled_end: '09:30', subject: 'Anatomía', group: 'M1', semester: '1',
        activity_type: 'theory', entry: '07:58', exit: '09:31', status: 'ATTENDED', late_minutes: 0, academic_hours: 2,
      },
      {
        date: '2026-11-04', scheduled_start: '08:00', scheduled_end: '09:30', subject: 'Anatomía', group: 'M1', semester: '1',
        activity_type: 'theory', entry: '08:12', exit: null, status: 'LATE', late_minutes: 12, academic_hours: 2,
      },
    ],
  },
  practice: {
    processed: true,
    provisional: true,
    paid_without_attendance_discount: false,
    summary: { scheduled: 2, attended: 1, late: 0, justified: 0, absent: 0, unregistered: 1, paid_hours: 2 },
    records: [
      {
        date: '2026-11-05', start: '14:00', end: '16:00', actual_start: '14:02', actual_end: '16:00', subject: 'Anatomía',
        group: 'P1', semester: '1', status: 'JUSTIFIED', hours: 2,
      },
      {
        date: '2026-11-06', start: '14:00', end: '16:00', actual_start: null, actual_end: null, subject: 'Anatomía',
        group: 'P1', semester: '1', status: 'UNREGISTERED', hours: 2,
      },
    ],
  },
  months: [
    { month: 11, year: 2026, month_name: 'Noviembre', provisional: true, is_current: true },
    { month: 10, year: 2026, month_name: 'Octubre', provisional: false, is_current: false },
  ],
}

test('the attendance answer is normalised once: corte, sections, times and months', () => {
  const view = normalizeAttendance(rawAttendance)
  assert.equal(view.provisional, true)
  assert.deepEqual(view.corte, { start: '2026-10-21', end: '2026-11-20' })
  assert.equal(view.theory.processed, true)
  assert.equal(view.theory.records[0].scheduled, '08:00 – 09:30')
  assert.equal(view.theory.records[0].entry, '07:58')
  assert.equal(view.theory.records[1].exit, null)
  assert.equal(view.theory.records[1].lateMinutes, 12)
  assert.equal(view.practice.records[0].hours, 2)
  assert.equal(view.practice.records[0].status, 'JUSTIFIED')
  assert.equal(view.practice.summary.justified, 0)
  assert.deepEqual(view.months.map((m) => [m.value, m.label, m.provisional, m.isCurrent]), [
    ['2026-11', 'Noviembre 2026 (provisional)', true, true],
    ['2026-10', 'Octubre 2026', false, false],
  ])
})

test('each section keeps its own processed and provisional flags', () => {
  const view = normalizeAttendance({
    ...rawAttendance,
    theory: { ...rawAttendance.theory, provisional: false },
  })
  assert.deepEqual([view.theory.processed, view.theory.provisional], [true, false])
  assert.deepEqual([view.practice.processed, view.practice.provisional], [true, true])
  assert.equal(view.practice.paidWithoutAttendanceDiscount, false)
  assert.equal(attendanceSectionState(view.practice), 'records')
})

test('a section the teacher has no data of is hidden, not announced as empty', () => {
  const view = normalizeAttendance(rawAttendance)
  const empty = { processed: false, provisional: false, summary: view.theory.summary, records: [] }
  assert.equal(attendanceSectionState(empty), 'hidden')
  assert.equal(attendanceSectionState({ ...empty, processed: true }), 'hidden')
  assert.equal(attendanceSectionState(view.theory), 'records')

  assert.deepEqual(attendanceSections(view), ['theory', 'practice'])
  assert.deepEqual(attendanceSections({ ...view, theory: { ...view.theory, processed: false, records: [] } }), ['practice'])
  const none = { ...view, theory: { ...view.theory, processed: false, records: [] }, practice: { ...view.practice, processed: false, records: [] } }
  assert.deepEqual(attendanceSections(none), [])
  assert.equal(NO_ATTENDANCE_MESSAGE, 'Todavía no hay asistencia registrada para este mes')
})

test('the provisional banner follows the month flag and only shows when there is something to show', () => {
  const view = normalizeAttendance(rawAttendance)
  assert.equal(showProvisionalNotice(view), true)
  // A published month: the sections the teacher has are closed, so no banner even if a section flag lingered.
  assert.equal(showProvisionalNotice({ ...view, provisional: false, practice: { ...view.practice, provisional: true } }), false)
  const none = { ...view, theory: { ...view.theory, processed: false, records: [] }, practice: { ...view.practice, processed: false, records: [] } }
  assert.equal(showProvisionalNotice(none), false)
})

test('practice rows nobody marked read «Sin registrar», neutral, and never as a fault', () => {
  assert.deepEqual(attendanceStatusLabel('UNREGISTERED', 0), { label: 'Sin registrar', tone: 'neutral' })
  const view = normalizeAttendance(rawAttendance)
  assert.equal(view.practice.records[1].status, 'UNREGISTERED')
  const items = practiceSummaryItems(view.practice.summary, false)
  assert.deepEqual(items.map((entry) => entry.label), ['Programadas', 'Asistidas', 'Con atraso', 'Justificadas', 'Sin registrar', 'Horas pagadas'])
  assert.equal(items.find((entry) => entry.label === 'Sin registrar')?.value, '1')
  // With no pending rows the faults card comes back; a real fault is always counted.
  const clean = practiceSummaryItems({ ...view.practice.summary, unregistered: 0 }, false).map((entry) => entry.label)
  assert.ok(clean.includes('Faltas') && !clean.includes('Sin registrar'))
  assert.ok(practiceSummaryItems({ ...view.practice.summary, unregistered: 0, absent: 2 }, false).some((entry) => entry.label === 'Faltas' && entry.value === '2'))
})

test('a pending class discounted in a published month says it was not registered and was discounted in that payment', () => {
  const discounted = normalizeAttendance({
    ...rawAttendance,
    practice: { ...rawAttendance.practice, provisional: false, unregistered_discounted: true },
  })
  assert.equal(discounted.practice.unregisteredDiscounted, true)
  assert.deepEqual(attendanceStatusLabel('UNREGISTERED', 0, true), { label: 'Sin registrar · descontada', tone: 'warning' })
  const items = practiceSummaryItems(discounted.practice.summary, false, true)
  assert.equal(items.find((entry) => entry.value === '1' && /Sin registrar/.test(entry.label))?.label, 'Sin registrar (descontadas)')
  assert.match(UNREGISTERED_DISCOUNTED_EXPLANATION, /no marcó esa clase/)
  assert.match(UNREGISTERED_DISCOUNTED_EXPLANATION, /descontó de tu pago de este mes/)
})

test('without a discount the wording of a class nobody marked is the one it always was', () => {
  // Open month, paid in full, an old server that sends no flag: nothing was discounted, so nothing says so.
  const view = normalizeAttendance(rawAttendance)
  assert.equal(view.practice.unregisteredDiscounted, false)
  assert.deepEqual(attendanceStatusLabel('UNREGISTERED', 0), { label: 'Sin registrar', tone: 'neutral' })
  assert.deepEqual(attendanceStatusLabel('UNREGISTERED', 0, false), { label: 'Sin registrar', tone: 'neutral' })
  assert.ok(practiceSummaryItems(view.practice.summary, false, false).some((entry) => entry.label === 'Sin registrar'))
  assert.equal(UNREGISTERED_EXPLANATION, '«Sin registrar» significa que administración todavía no marcó esa clase; no cuenta como falta.')
  // Another status never reads as discounted just because the month was.
  assert.deepEqual(attendanceStatusLabel('ABSENT', 0, true), { label: 'Falta', tone: 'destructive' })
  assert.deepEqual(attendanceStatusLabel('ATTENDED', 0, true), { label: 'Asistió', tone: 'success' })
})

test('while the month is open the practice hours are what is registered, not what is paid', () => {
  const summary = normalizeAttendance(rawAttendance).practice.summary
  assert.ok(practiceSummaryItems(summary, true).some((entry) => entry.label === 'Horas según lo registrado'))
  assert.ok(practiceSummaryItems(summary, false).some((entry) => entry.label === 'Horas pagadas' && entry.value === '2 h'))
})

test('a month paid without attendance discount says so', () => {
  assert.equal(PAID_IN_FULL_NOTICE, 'Este mes se pagó completo, sin descontar asistencia')
  const view = normalizeAttendance({
    ...rawAttendance,
    practice: { ...rawAttendance.practice, provisional: false, paid_without_attendance_discount: true },
  })
  assert.equal(view.practice.paidWithoutAttendanceDiscount, true)
})

test('statuses always carry words, with the late minutes next to the late label', () => {
  assert.deepEqual(attendanceStatusLabel('ATTENDED', 0), { label: 'Asistió', tone: 'success' })
  assert.deepEqual(attendanceStatusLabel('LATE', 12), { label: 'Atraso de 12 min', tone: 'warning' })
  assert.deepEqual(attendanceStatusLabel('NO_EXIT', 0), { label: 'Sin marcar salida', tone: 'warning' })
  assert.deepEqual(attendanceStatusLabel('ABSENT', 0), { label: 'Falta', tone: 'destructive' })
  assert.deepEqual(attendanceStatusLabel('JUSTIFIED', 0), { label: 'Justificada', tone: 'info' })
  assert.deepEqual(attendanceStatusLabel('WHATEVER', 0), { label: 'WHATEVER', tone: 'neutral' })
})

test('the corte timeline only asks for the next step on the latest published month', () => {
  const latest = groupPublishedMonths(history)[0]
  assert.match(timelineNextStep(latest, true) ?? '', /^Falta firmar la carta de retención en rectorado$/)
  assert.equal(timelineNextStep(latest, false), null)
  const invoicing = groupPublishedMonths([item({ has_retention: false, admin_adjustment: 0, has_admin_override: false, retention_amount: 0, net_payment: 3360 })])[0]
  assert.equal(timelineNextStep(invoicing, true), 'Emite tu factura por el monto a facturar')
  assert.equal(timelineNextStep(invoicing, false), null)
})

test('the planilla description capitalises «Prácticas» when it is the only type', () => {
  const billing = read('src/pages/BillingPage.tsx')
  assert.match(billing, /month\.practice && \(month\.regular \? 'prácticas' : 'Prácticas'\)/)
  assert.doesNotMatch(billing, /month\.practice && 'prácticas'/)
})

test('advisory copy: «y se suma un ajuste», singular «1 página», TOTAL retention dash', () => {
  const home = read('src/pages/DocenteHomePage.tsx')
  assert.match(home, /formula\.showRetention \? 'se ' : 'Se '/)
  assert.doesNotMatch(home, /\? '' : 'Se '/)
  assert.match(read('src/components/layout/Sidebar.tsx'), /children\.length === 1 \? 'página' : 'páginas'/)
  assert.match(read('src/pages/BillingPage.tsx'), /totals\.retention > 0 \? `- \$\{formatBs\(totals\.retention\)\}` : '—'/)
})

test('the theory summary reads in plain words', () => {
  const items = theorySummaryItems(normalizeAttendance(rawAttendance).theory.summary)
  assert.deepEqual(
    items.map((entry) => [entry.label, entry.value]),
    [
      ['Programadas', '4'],
      ['Asistidas', '2'],
      ['Con atraso', '1 (12 min)'],
      ['Sin salida', '0'],
      ['Faltas', '1'],
      ['Horas pagadas', '6 h'],
    ],
  )
  assert.equal(PROVISIONAL_NOTICE, 'Provisional: puede cambiar hasta que se publique la planilla')
  assert.equal(attendanceMonthLabel(11, 2026, false), 'Noviembre 2026')
})

// ─── S3: next class and pending items ────────────────────────────────────────

const schedule = {
  designations: [
    {
      subject: 'Anatomía',
      group_code: 'M1',
      schedule: [
        { dia: 'Lunes', hora_inicio: '08:00', hora_fin: '09:30', horas_academicas: 2 },
        { dia: 'Jueves', hora_inicio: '15:00', hora_fin: '16:30', horas_academicas: 2 },
      ],
    },
    { subject: 'Histología', group_code: 'T2', schedule: [{ dia: 'Jueves', hora_inicio: '10:00', hora_fin: '11:30', horas_academicas: 2 }] },
  ],
}

test('the next class is today when one is still to come, otherwise the next day with classes', () => {
  // 2026-11-12 is a Thursday; Bolivia is UTC-4.
  const morning = nextClass(schedule, new Date('2026-11-12T12:00:00Z')) // 08:00 in La Paz
  assert.deepEqual(
    [morning.subject, morning.group, morning.start, morning.end, morning.day, morning.isToday],
    ['Histología', 'T2', '10:00', '11:30', 'Jueves', true],
  )
  const afternoon = nextClass(schedule, new Date('2026-11-12T18:00:00Z')) // 14:00
  assert.equal(afternoon.subject, 'Anatomía')
  assert.equal(afternoon.start, '15:00')
  const evening = nextClass(schedule, new Date('2026-11-12T22:00:00Z')) // 18:00 → next Monday
  assert.deepEqual([evening.day, evening.isToday, evening.start], ['Lunes', false, '08:00'])
  assert.equal(nextClass({ designations: [] }, new Date('2026-11-12T12:00:00Z')), null)
})

test('pending items list the retention letter, answered requests and unread messages, and nothing else', () => {
  const [october] = groupPublishedMonths([item(), september])
  const pending = buildPendingItems({
    latest: october,
    answeredRequests: 1,
    unreadMessages: 2,
    unreadNotifications: 3,
  })
  assert.deepEqual(pending.map((entry) => entry.id), ['retention-letter', 'requests', 'messages', 'notifications'])
  assert.equal(pending[0].to, RETENTION_LETTER_PATH)
  assert.equal(pending[1].to, '/portal/requests')
  assert.equal(pending[2].to, '/portal/chat')
  assert.equal(pending[3].to, '/portal/notifications')
  assert.deepEqual(buildPendingItems({ latest: null, answeredRequests: 0, unreadMessages: 0, unreadNotifications: 0 }), [])
})

test('only requests answered in the last two weeks count as news', () => {
  const now = new Date('2026-11-12T12:00:00Z')
  assert.equal(
    countRecentlyAnswered(
      [
        { status: 'approved', responded_at: '2026-11-11T09:00:00' },
        { status: 'rejected', responded_at: '2026-10-01T09:00:00' },
        { status: 'pending', responded_at: null },
        { status: 'approved' },
      ],
      now,
    ),
    1,
  )
})

// ─── S2: grouped navigation ──────────────────────────────────────────────────

test('the docente sidebar is grouped by job, in the agreed order', () => {
  const shape = docenteNav.map((entry) =>
    'children' in entry
      ? { group: entry.label, items: entry.children.map((child) => [child.label, child.to]) }
      : { top: [entry.label, entry.to] },
  )
  assert.deepEqual(shape, [
    { top: ['Inicio', '/portal'] },
    {
      group: 'Mi dictado',
      items: [
        ['Mi horario', '/portal/schedule'],
        ['Mi asistencia', '/portal/asistencia'],
        ['Reservar aula', '/portal/classroom-reservations'],
        ['Exámenes', '/portal/examenes'],
      ],
    },
    {
      group: 'Mis pagos',
      items: [
        ['Planilla del mes', '/portal/planilla'],
        ['Histórico', '/portal/history'],
        ['Carta de retención', RETENTION_LETTER_PATH],
      ],
    },
    {
      group: 'Comunicación',
      items: [
        ['Mensajes', '/portal/chat'],
        ['Solicitudes', '/portal/requests'],
        ['Notificaciones', '/portal/notifications'],
      ],
    },
    { group: 'Cuenta', items: [['Mi perfil', '/portal/profile']] },
  ])
  assert.equal(docenteNav[0].exact, true)
})

test('the retention letter hides only for teachers without retention, and the rest of the groups stay', () => {
  const withLetter = getDocenteNavEntries(true)
  const withoutLetter = getDocenteNavEntries(false)
  const paths = (entries) => entries.flatMap((entry) => ('children' in entry ? entry.children : [entry])).map((entry) => entry.to)
  assert.ok(paths(withLetter).includes(RETENTION_LETTER_PATH))
  assert.ok(paths(getDocenteNavEntries(undefined)).includes(RETENTION_LETTER_PATH))
  assert.ok(!paths(withoutLetter).includes(RETENTION_LETTER_PATH))
  assert.equal(paths(withoutLetter).length, paths(withLetter).length - 1)
  assert.equal(getDocenteNavItems(false).length, paths(withoutLetter).length)
  assert.deepEqual(withoutLetter.filter((entry) => 'children' in entry).map((entry) => entry.label), [
    'Mi dictado', 'Mis pagos', 'Comunicación', 'Cuenta',
  ])
})

test('header titles follow the new names and the active group follows the route', () => {
  assert.equal(getTitleFromPath('/portal'), 'Inicio')
  assert.equal(getTitleFromPath('/portal/planilla'), 'Planilla del mes')
  assert.equal(getTitleFromPath('/portal/asistencia'), 'Mi asistencia')
  assert.equal(getTitleFromPath('/portal/examenes'), 'Exámenes')
  assert.equal(getActiveGroupLabel('/portal/asistencia', docenteNav), 'Mi dictado')
  assert.equal(getActiveGroupLabel('/portal/planilla', docenteNav), 'Mis pagos')
  assert.equal(getActiveGroupLabel('/portal/chat', docenteNav), 'Comunicación')
  assert.equal(getActiveGroupLabel('/portal', docenteNav), undefined)
})

// ─── structural contract ─────────────────────────────────────────────────────

test('routes: Inicio is the index, the payroll lives at /portal/planilla, attendance and exams are inside the portal', () => {
  const app = read('src/App.tsx')
  const portal = app.slice(app.indexOf('path="/portal"'))
  assert.match(portal, /<Route index element=\{<DocenteHomePage \/>\} \/>/)
  assert.match(portal, /path="planilla" element=\{<BillingPage \/>\}/)
  assert.match(portal, /path="asistencia" element=\{<MyAttendancePage \/>\}/)
  assert.match(portal, /path="examenes" element=\{<DocenteExamsPage \/>\}/)
  assert.match(app, /path="\/examenes"/, 'the standalone exam route keeps working for admins and old links')
})

test('exams page asks for the ticket only when the teacher presses the button', () => {
  const page = read('src/pages/DocenteExamsPage.tsx')
  assert.match(page, /useStaffExamsHandoff\(\)/)
  assert.match(page, /window\.location\.assign\(url\)/)
  assert.match(page, /Abrir sistema de exámenes/)
  assert.doesNotMatch(page, /useEffect/, 'no automatic redirect on mount')
  assert.match(page, /examsHandoffFailure\(/)
  assert.match(page, /Intentar de nuevo/)
})

test('docente sidebar reuses the admin accordion and the icon-rail menu', () => {
  const sidebar = read('src/components/layout/Sidebar.tsx')
  assert.match(sidebar, /function DocenteSidebarNav\(/)
  const docente = sidebar.slice(sidebar.indexOf('function DocenteSidebarNav('), sidebar.indexOf('function UserMenu('))
  assert.match(docente, /getDocenteNavEntries\(/)
  assert.match(docente, /<AdminGroup/)
  assert.match(docente, /side="docente"/)
  assert.match(docente, /useIconMode\(\)/)
})

test('the new pages use copy in neutral Spanish with tú, never voseo', () => {
  const voseo = /(?<![\p{L}])(Pasá|Emití|Generá|Contactá|Revisá|Escribí|Abrí|Probá|Avisale|Activá|Vos|tenés|querés|podés|Mirá|Elegí|Pedí|Volvé|Intentá|necesitás|emitís)(?![\p{L}])/u
  for (const path of [
    'src/pages/DocenteHomePage.tsx',
    'src/pages/BillingPage.tsx',
    'src/pages/MyAttendancePage.tsx',
    'src/pages/DocenteExamsPage.tsx',
    'src/lib/docentePortal.ts',
    'src/lib/billingInvoice.ts',
    'src/lib/examsHandoff.ts',
  ]) {
    assert.doesNotMatch(read(path), voseo, `${path} must not use voseo`)
  }
})
