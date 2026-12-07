// Pure lines of the Rematrícula receipt (R2): the informative amounts the student sees before sending the request.

import { tEs, type Translate } from '../i18n/student/core.ts'
import { formatBs } from './reenrollmentState.ts'
import type { GroupChoices, StudentReenrollmentView } from './studentPortalState.ts'

// Same cap as estimateAmounts: only the first three recursado subjects are charged.
const RECURSADO_CHARGED_MAX = 3

export interface ReceiptLine {
  qty: number
  label: string
  amount: string
}

export interface StudentReceipt {
  title: string
  subtitle: string[]
  items: ReceiptLine[]
  total: string
  notes: [string, string]
  /** Shown next to the receipt when more recursado subjects are chosen than are charged. */
  limitNote: string | null
}

interface ReceiptInput {
  eligibility: StudentReenrollmentView['eligibility']
  choices: GroupChoices
  termCode?: string
  studentName?: string
  documentNumber?: string
}

export function buildReceipt({ eligibility, choices, termCode, studentName, documentNumber }: ReceiptInput, t: Translate = tEs): StudentReceipt {
  const { scholarship } = eligibility
  const perSubject = eligibility.recursado_fee.per_subject ?? 0
  const chosen = eligibility.recursado.filter((subject) => subject.code && choices[subject.code])
  const charged = Math.min(chosen.length, RECURSADO_CHARGED_MAX)

  const items: ReceiptLine[] = []
  if (scholarship.cuotas > 0) {
    items.push({ qty: scholarship.cuotas, label: t('receipt.fees', { amount: formatBs(scholarship.cuota) }), amount: formatBs(scholarship.total) })
  }
  chosen.forEach((subject, index) => {
    items.push({ qty: 1, label: t('receipt.recursado', { name: subject.name }), amount: index < charged ? formatBs(perSubject) : t('receipt.noCharge') })
  })

  const who = [studentName, documentNumber].filter(Boolean).join(' · ')
  return {
    title: 'UPDS COBIJA',
    subtitle: [termCode ? t('receipt.term', { term: termCode }) : '', who].filter(Boolean),
    items,
    total: formatBs(scholarship.total + charged * perSubject),
    notes: [t('receipt.note1'), t('receipt.note2')],
    limitNote: chosen.length > charged ? t('receipt.limit', { n: charged }) : null,
  }
}
