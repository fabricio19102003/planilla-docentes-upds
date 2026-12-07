import { CircleCheck, CircleX, Hourglass, type LucideIcon } from 'lucide-react'

import { DisplayFigure, InfoTip, ProgressRing, Sheet } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { StudentDetail } from '@/lib/academicRecordsState'
import { periodAverageLabel, summarizeHistory, type PeriodAverage } from '@/lib/studentHistorySummary'
import { averageDecimals, historyCounts } from './history-view'

interface LegendRowProps {
  icon: LucideIcon
  tone: 'ok' | 'bad' | 'warn'
  label: string
  tip: string
  value: number
  of?: number
}

function LegendRow({ icon: Icon, tone, label, tip, value, of }: LegendRowProps) {
  const t = useStudentT()
  return (
    <li className="sp-hist-legend-row" data-tone={tone}>
      <span aria-hidden="true" className="sp-hist-legend-tile"><Icon /></span>
      <span className="sp-hist-legend-label">
        {label}
        <InfoTip content={tip} label={t('history.legend.tipLabel', { label })} />
      </span>
      <b className="sp-hist-legend-value">
        <DisplayFigure value={value} size="md" />
        {of === undefined ? null : <small>{t('history.legend.of', { total: of })}</small>}
      </b>
    </li>
  )
}

/** The editorial summary of the history: a big average, the career ring and the legend of subjects. */
export function HistorySummary({ history, periodAverage }: { history: StudentDetail['history']; periodAverage: PeriodAverage | null }) {
  const t = useStudentT()
  const { progress } = summarizeHistory(history)
  const average = periodAverage?.average ?? null
  const counts = historyCounts(history)
  return (
    <section aria-label={t('history.summary.label')}>
      <Sheet depth={3} padding="none" className="sp-hist-summary">
        <div className="sp-hist-avg">
          <span className="sp-hist-avg-label">
            {periodAverage ? periodAverageLabel(periodAverage.term_code, t) : t('history.avg.label')}
            <InfoTip content={t('history.avg.tip')} label={t('history.avg.tipLabel')} />
          </span>
          {average === null
            ? <span className="sp-figure sp-hist-avg-empty" data-size="xl">—</span>
            : <DisplayFigure value={average} decimals={averageDecimals(average)} size="xl" />}
          <span className="sp-hist-avg-sub">{t('history.avg.sub')}</span>
        </div>
        <div className="sp-hist-ring">
          <ProgressRing value={progress} size={150} stroke={12} label={t('history.ring.label')}>
            <span className="sp-hist-ring-text">{progress}%</span>
          </ProgressRing>
          <span className="sp-hist-ring-caption">
            {t('history.ring.label')}
            <InfoTip content={t('history.ring.tip')} label={t('history.ring.tipLabel')} />
          </span>
        </div>
        <ul className="sp-hist-legend">
          <LegendRow icon={CircleCheck} tone="ok" label={t('history.legend.approved')} tip={t('history.legend.approvedTip')} value={counts.approved} of={counts.total} />
          {counts.toRetake > 0 && (
            <LegendRow icon={CircleX} tone="bad" label={t('history.legend.retake')} tip={t('history.legend.retakeTip')} value={counts.toRetake} />
          )}
          {counts.inProgress > 0 && (
            <LegendRow icon={Hourglass} tone="warn" label={t('history.legend.inProgress')} tip={t('history.legend.inProgressTip')} value={counts.inProgress} />
          )}
        </ul>
      </Sheet>
    </section>
  )
}
