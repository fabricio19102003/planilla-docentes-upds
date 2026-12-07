import type { ReactNode } from 'react'

import { DisplayFigure, Eyebrow, InfoTip, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatBs, type Eligibility } from '@/lib/reenrollmentState'
import type { estimateAmounts } from '@/lib/studentPortalState'
import { RECURSADO_CHARGED_MAX } from './reenrollment-view'

interface SummarySheetProps {
  title: string
  /** Closing line under the receipt when more recursado subjects are chosen than are charged. */
  limitNote: string | null
  /** The printable receipt. */
  children: ReactNode
  amounts: ReturnType<typeof estimateAmounts>
  eligibility: Pick<Eligibility, 'recursado' | 'recursado_fee'>
}

/** Summary sheet: cuota and recursado lines with their rules in tips, the total as a display figure, and the printable receipt. */
export function SummarySheet({ title, limitNote, children, amounts, eligibility }: SummarySheetProps) {
  const t = useStudentT()
  const perSubject = eligibility.recursado_fee.per_subject ?? 0
  const total = amounts.cuotasTotal + amounts.recursadoTotal
  return (
    <Sheet depth={3} padding="md" className="rm-summary">
      <Eyebrow>{t('sum.eyebrow')}</Eyebrow>
      <h2 className="rm-summary-title">{title}</h2>
      <ul className="rm-lines">
        {amounts.cuotas > 0 && (
          <li>
            <span className="rm-line-label">
              {t('sum.fees', { n: amounts.cuotas, amount: formatBs(amounts.cuota) })}
              <InfoTip label={t('sum.feesTip')}
                content={t('sum.feesTipText', { label: amounts.scholarshipLabel, total: formatBs(amounts.cuotasTotal) })} />
            </span>
            <b>{formatBs(amounts.cuotasTotal)}</b>
          </li>
        )}
        {eligibility.recursado.length > 0 && (
          <li>
            <span className="rm-line-label">
              {t('sum.recursado', { n: amounts.recursadoChosen })}
              <InfoTip label={t('sum.recursadoTip')}
                content={t('sum.recursadoTipText', { amount: formatBs(perSubject), max: RECURSADO_CHARGED_MAX })} />
            </span>
            <b>{formatBs(amounts.recursadoTotal)}</b>
          </li>
        )}
      </ul>
      <div className="rm-total" aria-live="polite">
        <span className="rm-total-label">{t('sum.totalDue')}</span>
        <DisplayFigure value={total} prefix="Bs" size="lg" className="rm-total-figure" />
      </div>
      {children}
      {limitNote && <p className="rm-limit">{limitNote}</p>}
    </Sheet>
  )
}
