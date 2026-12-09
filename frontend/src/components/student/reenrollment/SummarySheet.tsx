import type { ReactNode } from 'react'

import { DisplayFigure, Eyebrow, InfoTip, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatBs, type Eligibility } from '@/lib/reenrollmentState'
import { scholarshipName } from '@/components/student/student-labels'
import { semesterEstimate } from './reenrollment-view'

interface SummarySheetProps {
  /** Closing line under the receipt when more recursado subjects are chosen than are charged. */
  limitNote: string | null
  /** The printable receipt. */
  children: ReactNode
  eligibility: Pick<Eligibility, 'recursado' | 'recursado_fee' | 'scholarship'>
}

/**
 * «Costo estimado del semestre»: the SIPAD estimate, labelled as such. The scholarship is the one estimated by the average
 * (not the plan of the payment report), each line says where it is paid, the recursado rule reads in normal text.
 */
export function SummarySheet({ limitNote, children, eligibility }: SummarySheetProps) {
  const t = useStudentT()
  const estimate = semesterEstimate(eligibility, t)
  const { scholarship } = eligibility
  return (
    <Sheet depth={3} padding="md" className="rm-summary">
      <Eyebrow>{t('sum.eyebrow')}</Eyebrow>
      <h2 className="rm-summary-title">{estimate.title}</h2>
      <p className="rm-scholarship">
        {estimate.scholarship}
        <InfoTip label={t('sum.feesTip')} content={t('sum.feesTipText', { label: scholarship.category ? scholarshipName(scholarship.category, t) : scholarship.label, total: formatBs(scholarship.total) })} />
      </p>
      <ul className="rm-lines">
        {estimate.lines.map((line) => (
          <li key={line.key}>
            <span className="rm-line-label">
              <span>{line.label}</span>
              <small>{line.channel}</small>
            </span>
            <b>{line.amount}</b>
          </li>
        ))}
      </ul>
      <div className="rm-total" aria-live="polite">
        <span className="rm-total-label">{estimate.totalLabel}</span>
        <DisplayFigure value={estimate.total} prefix="Bs" size="lg" className="rm-total-figure" />
        <p className="rm-total-note">{estimate.note}</p>
      </div>
      {children}
      {limitNote && <p className="rm-limit">{limitNote}</p>}
    </Sheet>
  )
}
