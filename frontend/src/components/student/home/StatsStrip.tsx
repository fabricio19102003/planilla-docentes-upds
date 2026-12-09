import { CircleAlert } from 'lucide-react'
import type { ReactNode } from 'react'

import { DisplayFigure, InfoTip, ProgressRing } from '@/components/student'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatBs, type Eligibility } from '@/lib/reenrollmentState'
import type { HistorySummary, PeriodAverage } from '@/lib/studentHistorySummary'
import { averageFigure, formatDecimal } from '@/lib/studentHomeState'
import { scholarshipName } from '../student-labels'
import { STAT_TIPS } from './home-state'

interface StatsStripProps {
  history: { summary: HistorySummary | null; periodAverage: PeriodAverage | null; isError: boolean }
  eligibility: { data: Eligibility | null; isError: boolean }
}

function StatCell({ label, tip, tipLabel, children, sub }: { label: string; tip: string; tipLabel: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <li className="sph-stat">
      <span className="sph-lbl">
        {label}
        <InfoTip content={tip} label={tipLabel} />
      </span>
      {children}
      {sub ? <span className="sph-stat-sub">{sub}</span> : null}
    </li>
  )
}

function Missing({ children }: { children: string }) {
  return <span className="sph-missing"><CircleAlert aria-hidden="true" />{children}</span>
}

function Pending({ failed, children }: { failed: boolean; children: ReactNode }) {
  const t = useStudentT()
  return failed ? <Missing>{t('data.missing')}</Missing> : <>{children}</>
}

/** Promedio, avance, aprobadas and cuota as display figures, each with a tip that explains it. */
export function StatsStrip({ history, eligibility }: StatsStripProps) {
  const t = useStudentT()
  const { summary } = history
  const scholarship = eligibility.data?.scholarship
  const empty = summary !== null && summary.total === 0
  const loadingHistory = summary === null && !history.isError
  const loadingScholarship = !scholarship && !eligibility.isError
  // The big figure is the average that defines the scholarship (last concluded period), not the whole-career one.
  const graded = eligibility.data?.graded_term
  const figure = averageFigure(history.periodAverage
    ?? (graded && scholarship?.average != null ? { term_code: graded, average: scholarship.average, subjects: 0 } : null))
  const careerAverage = summary?.average != null ? t('stats.careerAverage', { average: formatDecimal(summary.average) }) : null

  return (
    <ul aria-label={t('stats.summary')} className="sph-strip">
      <StatCell
        label={t('stats.average')}
        tip={t(STAT_TIPS.promedio)}
        tipLabel={t('stats.averageTip')}
        sub={loadingHistory ? undefined : (
          <>
            {figure ? t('stats.lastPeriod', { term: figure.term }) : t('stats.noFinal')}
            {careerAverage ? <span className="sph-stat-note">{careerAverage}</span> : null}
          </>
        )}
      >
        {loadingHistory ? <Skeleton className="sph-skel-fig" /> : figure
          ? <DisplayFigure value={figure.value} decimals={figure.decimals} size="lg" />
          : <Missing>{t('stats.noGrades')}</Missing>}
      </StatCell>
      <StatCell label={t('stats.progress')} tip={t(STAT_TIPS.avance)} tipLabel={t('stats.progressTip')} sub={summary && !empty ? t('stats.progressSub') : undefined}>
        {loadingHistory ? <Skeleton className="sph-skel-ring" /> : summary && !empty
          ? <ProgressRing value={summary.progress} size={112} label={t('stats.progress')} />
          : <Pending failed={history.isError}><Missing>{t('stats.noSubjects')}</Missing></Pending>}
      </StatCell>
      <StatCell label={t('stats.approved')} tip={t(STAT_TIPS.aprobadas)} tipLabel={t('stats.approvedTip')} sub={summary && !empty ? t('stats.approvedSub') : undefined}>
        {loadingHistory ? <Skeleton className="sph-skel-fig" /> : summary && !empty
          ? <DisplayFigure value={summary.approved} size="lg" suffix={t('stats.approvedOf', { total: summary.total })} />
          : <Pending failed={history.isError}><Missing>{t('stats.noSubjects')}</Missing></Pending>}
      </StatCell>
      <StatCell
        label={t('stats.fee')}
        tip={t(STAT_TIPS.cuota)}
        tipLabel={t('stats.feeTip')}
        sub={scholarship ? (
          <>
            {t('stats.feeTotal', { label: scholarshipName(scholarship.category, t), total: formatBs(scholarship.total) })}
            {!scholarship.never_failed ? <span className="sph-stat-note">{t('stats.scholarshipNote')}</span> : null}
            <span className="sph-stat-note">{t('stats.informative')}</span>
          </>
        ) : undefined}
      >
        {scholarship
          ? <DisplayFigure value={scholarship.cuota} decimals={Number.isInteger(scholarship.cuota) ? 0 : 2} size="lg" prefix="Bs" suffix={`× ${scholarship.cuotas}`} />
          : loadingScholarship ? <Skeleton className="sph-skel-fig" /> : <Missing>{t('data.missing')}</Missing>}
      </StatCell>
    </ul>
  )
}
