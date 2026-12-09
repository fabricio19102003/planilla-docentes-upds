/** Pure summary of a student's academic history for the student portal. */

import { tEs, type MessageKey, type Translate } from '../i18n/student/core.ts'
import { termAverage, type RecordStatus, type StudentDetail } from './academicRecordsState.ts'

export type RecordOutcome = 'approved' | 'failed' | 'withdrawn' | 'pending'

export interface HistorySummary {
  /** Average of the final grades of approved and failed records, like the period average. */
  average: number | null
  /** Distinct subjects approved at least once. */
  approved: number
  /** Distinct subjects in the history: the portal does not receive the curriculum total. */
  total: number
  /** Approved over total, rounded to a whole percentage. */
  progress: number
}

const OUTCOMES: Record<RecordStatus, RecordOutcome> = {
  aprobado: 'approved',
  reprobado: 'failed',
  retirado: 'withdrawn',
  pendiente: 'pending',
}

export function classifyRecord(status: RecordStatus): RecordOutcome {
  return OUTCOMES[status]
}

export function summarizeHistory(history: StudentDetail['history']): HistorySummary {
  const records = history.flatMap(({ records: termRecords }) => termRecords)
  const subjects = new Set(records.map((record) => record.subject_code))
  const approved = new Set(records.filter((record) => record.status === 'aprobado').map((record) => record.subject_code))
  return {
    average: termAverage(records),
    approved: approved.size,
    total: subjects.size,
    progress: subjects.size === 0 ? 0 : Math.round((approved.size / subjects.size) * 100),
  }
}

/** The average of the concluded regular period that defines the scholarship (null when it has no final grades). */
export interface PeriodAverage {
  term_code: string
  average: number
  subjects: number
}

/** A history term as the student portal receives it: with the semester studied (null for intensive terms). */
export type StudentHistoryTerm = StudentDetail['history'][number] & { studied_semester?: number | null }

export interface StudentHistoryPayload {
  history: StudentHistoryTerm[]
  period_average: PeriodAverage | null
}

const MAX_ORDINAL_SEMESTER = 10

/** «Quinto semestre»; beyond the tenth (or an odd value) it falls back to «Semestre 11». */
export function semesterLabel(semester: number, t: Translate = tEs): string {
  if (Number.isInteger(semester) && semester >= 1 && semester <= MAX_ORDINAL_SEMESTER) return t(`semester.${semester}` as MessageKey)
  return t('semester.n', { n: semester })
}

/** Average with the es-BO decimal comma and only the decimals it has: 78.4 -> «78,4». */
export function formatAverage(average: number): string {
  return String(Number(average.toFixed(2))).replace('.', ',')
}

export function periodAverageLabel(termCode: string, t: Translate = tEs): string {
  return t('history.avg.labelOf', { term: termCode })
}

export function periodAverageText(period: PeriodAverage, t: Translate = tEs): string {
  return `${periodAverageLabel(period.term_code, t)}: ${formatAverage(period.average)}`
}
