import type { AttendanceMonthResponse, BillingEntry } from './api'

// Fixed "today" for the portal specs: Thursday 12 November 2026, 08:00 in La Paz.
export const PORTAL_NOW = new Date('2026-11-12T12:00:00Z')

function designation(subject: string, group: string, hours: number, gross: number, retention: number, adjustment = 0) {
  const net = gross - retention + adjustment
  return {
    subject,
    group,
    semester: '1',
    hours,
    gross_payment: gross,
    retention_rate: 0.13,
    retention_amount: retention,
    admin_adjustment: adjustment,
    net_payment: net,
    payment: net,
    has_admin_override: adjustment !== 0,
    source_key: `${subject}-${group}`,
  }
}

const octoberBase: BillingEntry = {
  month: 10,
  year: 2026,
  month_name: 'Octubre',
  planilla_type: 'regular',
  published_at: '2026-11-03T10:15:00',
  start_date: '2026-09-21',
  end_date: '2026-10-20',
  excluded_days: [{ date: '2026-10-15', reason: 'Jornada institucional' }],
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
  designations: [
    designation('Anatomía Humana I', 'M-01', 32, 1920, 249.6, 120),
    designation('Histología I', 'M-02', 24, 1440, 187.2),
  ],
}

export const octoberRetention: BillingEntry = octoberBase

export const septemberRetention: BillingEntry = {
  ...octoberBase,
  month: 9,
  month_name: 'Septiembre',
  published_at: '2026-10-03T09:00:00',
  start_date: '2026-08-21',
  end_date: '2026-09-20',
  excluded_days: [],
  admin_adjustment: 0,
  has_admin_override: false,
  net_payment: 2923.2,
  designations: [designation('Anatomía Humana I', 'M-01', 56, 3360, 436.8)],
}

export const octoberPractice: BillingEntry = {
  ...octoberBase,
  planilla_type: 'practice',
  total_hours: 10,
  rate_per_hour: 50,
  gross_payment: 500,
  retention_amount: 0,
  admin_adjustment: 0,
  has_admin_override: false,
  net_payment: 500,
  excluded_days: [],
  designations: [designation('Anatomía Práctica', 'P-01', 10, 500, 0)],
}

/** A teacher without retention invoices the whole amount. */
export const octoberInvoice: BillingEntry = {
  ...octoberBase,
  retention_amount: 0,
  admin_adjustment: 0,
  has_admin_override: false,
  has_retention: false,
  net_payment: 3360,
  designations: [designation('Anatomía Humana I', 'M-01', 56, 3360, 0)],
}

export const octoberWithoutDetail: BillingEntry = {
  ...octoberBase,
  data_status: 'legacy_unavailable',
  unavailable_reason: 'Esta publicación no conserva el detalle de horas y montos.',
  total_hours: null,
  rate_per_hour: null,
  gross_payment: null,
  retention_amount: null,
  admin_adjustment: null,
  net_payment: null,
  retention_rate: null,
  designations: [],
}

const emptyTheorySummary = { scheduled: 0, attended: 0, late: 0, late_minutes: 0, no_exit: 0, absent: 0, paid_hours: 0 }
const emptyPracticeSummary = { scheduled: 0, attended: 0, late: 0, justified: 0, absent: 0, unregistered: 0, paid_hours: 0 }

export const novemberAttendance: AttendanceMonthResponse = {
  month: 11,
  year: 2026,
  month_name: 'Noviembre',
  corte_start: '2026-10-21',
  corte_end: '2026-11-20',
  provisional: true,
  processed: true,
  theory: {
    processed: true,
    provisional: true,
    summary: { scheduled: 4, attended: 2, late: 1, late_minutes: 12, no_exit: 0, absent: 1, paid_hours: 6 },
    records: [
      {
        date: '2026-11-03', scheduled_start: '08:00', scheduled_end: '09:30', subject: 'Anatomía Humana I', group: 'M-01', semester: '1',
        activity_type: 'theory', entry: '07:58', exit: '09:31', status: 'ATTENDED', late_minutes: 0, academic_hours: 2,
      },
      {
        date: '2026-11-04', scheduled_start: '08:00', scheduled_end: '09:30', subject: 'Anatomía Humana I', group: 'M-01', semester: '1',
        activity_type: 'theory', entry: '08:12', exit: '09:30', status: 'LATE', late_minutes: 12, academic_hours: 2,
      },
      {
        date: '2026-11-05', scheduled_start: '10:00', scheduled_end: '11:30', subject: 'Histología I', group: 'M-02', semester: '1',
        activity_type: 'theory', entry: null, exit: null, status: 'ABSENT', late_minutes: 0, academic_hours: 0,
      },
    ],
  },
  practice: {
    processed: true,
    provisional: true,
    paid_without_attendance_discount: false,
    summary: { scheduled: 2, attended: 1, late: 0, justified: 1, absent: 0, unregistered: 0, paid_hours: 4 },
    records: [
      {
        date: '2026-11-06', start: '14:00', end: '16:00', actual_start: '14:00', actual_end: '16:00', subject: 'Anatomía Práctica',
        group: 'P-01', semester: '1', status: 'ATTENDED', hours: 2,
      },
      {
        date: '2026-11-09', start: '14:00', end: '16:00', actual_start: null, actual_end: null, subject: 'Anatomía Práctica',
        group: 'P-01', semester: '1', status: 'JUSTIFIED', hours: 2,
      },
    ],
  },
  months: [
    { month: 11, year: 2026, month_name: 'Noviembre', provisional: true, is_current: true },
    { month: 10, year: 2026, month_name: 'Octubre', provisional: false, is_current: false },
  ],
}

export const octoberAttendance: AttendanceMonthResponse = {
  ...novemberAttendance,
  month: 10,
  year: 2026,
  month_name: 'Octubre',
  provisional: false,
  corte_start: '2026-09-21',
  corte_end: '2026-10-20',
  theory: {
    processed: true,
    provisional: false,
    summary: { scheduled: 1, attended: 1, late: 0, late_minutes: 0, no_exit: 0, absent: 0, paid_hours: 2 },
    records: [
      {
        date: '2026-10-06', scheduled_start: '08:00', scheduled_end: '09:30', subject: 'Anatomía Humana I', group: 'M-01', semester: '1',
        activity_type: 'theory', entry: '07:55', exit: '09:30', status: 'ATTENDED', late_minutes: 0, academic_hours: 2,
      },
    ],
  },
  practice: { processed: false, provisional: false, paid_without_attendance_discount: false, summary: emptyPracticeSummary, records: [] },
}

/** The teacher has nothing registered for the month yet: no section at all. */
export const unprocessedAttendance: AttendanceMonthResponse = {
  ...novemberAttendance,
  processed: false,
  theory: { processed: false, provisional: false, summary: emptyTheorySummary, records: [] },
  practice: {
    processed: false, provisional: false, paid_without_attendance_discount: false, summary: emptyPracticeSummary, records: [],
  },
}

const practiceRow = (date: string, status: string) => ({
  date, start: '14:00', end: '16:00', actual_start: null, actual_end: null, subject: 'Anatomía Práctica',
  group: 'P-01', semester: '1', status, hours: 2,
})

/** Open month: staff has not marked the practice grid yet, so nothing may read as a fault. */
export const unregisteredPracticeAttendance: AttendanceMonthResponse = {
  ...novemberAttendance,
  theory: { processed: false, provisional: false, summary: emptyTheorySummary, records: [] },
  practice: {
    processed: true,
    provisional: true,
    paid_without_attendance_discount: false,
    summary: { scheduled: 3, attended: 0, late: 0, justified: 0, absent: 0, unregistered: 3, paid_hours: 0 },
    records: [practiceRow('2026-11-06', 'UNREGISTERED'), practiceRow('2026-11-09', 'UNREGISTERED'), practiceRow('2026-11-10', 'UNREGISTERED')],
  },
}

/** Published practice payroll paid without attendance discount (59 h from the snapshot); only practice, no theory. */
export const paidInFullPracticeAttendance: AttendanceMonthResponse = {
  ...novemberAttendance,
  provisional: false,
  theory: { processed: false, provisional: false, summary: emptyTheorySummary, records: [] },
  practice: {
    processed: true,
    provisional: false,
    paid_without_attendance_discount: true,
    summary: { scheduled: 3, attended: 1, late: 0, justified: 0, absent: 0, unregistered: 2, paid_hours: 59 },
    records: [practiceRow('2026-11-06', 'ATTENDED'), practiceRow('2026-11-09', 'UNREGISTERED'), practiceRow('2026-11-10', 'UNREGISTERED')],
  },
}
