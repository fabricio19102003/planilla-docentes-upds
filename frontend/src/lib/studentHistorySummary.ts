/** Pure summary of a student's academic history for the student portal. */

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

const SEMESTER_WORDS = ['Primer', 'Segundo', 'Tercer', 'Cuarto', 'Quinto', 'Sexto', 'Séptimo', 'Octavo', 'Noveno', 'Décimo']

/** «Quinto semestre»; beyond the tenth (or an odd value) it falls back to «Semestre 11». */
export function semesterLabel(semester: number): string {
  const word = Number.isInteger(semester) ? SEMESTER_WORDS[semester - 1] : undefined
  return word ? `${word} semestre` : `Semestre ${semester}`
}

/** Average with the es-BO decimal comma and only the decimals it has: 78.4 -> «78,4». */
export function formatAverage(average: number): string {
  return String(average).replace('.', ',')
}

export function periodAverageLabel(termCode: string): string {
  return `Promedio del período ${termCode}`
}

export function periodAverageText(period: PeriodAverage): string {
  return `${periodAverageLabel(period.term_code)}: ${formatAverage(period.average)}`
}
