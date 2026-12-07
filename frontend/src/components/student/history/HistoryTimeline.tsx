import { Badge } from '@/components/ui/badge'
import { DisplayFigure, Timeline, TimelineItem } from '@/components/student'
import { HistorySummary } from '@/components/student/history/HistorySummary'
import { SubjectRow } from '@/components/student/history/SubjectRow'
import { averageDecimals, periodTone } from '@/components/student/history/history-view'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { plural } from '@/i18n/student/core'
import { termAverage } from '@/lib/academicRecordsState'
import { semesterLabel, type StudentHistoryPayload } from '@/lib/studentHistorySummary'
import '@/styles/student/history.css'

/** Student portal history: the summary sheet on top, then one collapsible timeline item per period with its subjects. */
export function HistoryTimeline({ history, periodAverage }: { history: StudentHistoryPayload['history']; periodAverage: StudentHistoryPayload['period_average'] }) {
  const t = useStudentT()
  return (
    <div className="sp-hist">
      <HistorySummary history={history} periodAverage={periodAverage} />
      <Timeline>
        {history.map(({ term, records, studied_semester: studied }, index) => {
          const average = termAverage(records)
          const semester = typeof studied === 'number' ? semesterLabel(studied, t) : null
          const subjects = plural(t, records.length, 'history.subjects.one', 'history.subjects.other')
          // Regular periods read «I/2026 · Quinto semestre»: the stored name («Primer semestre 2026») would mix the
          // period with the career semester and is not translated. Intensive courses keep their name.
          const label = term.is_intensive ? term.name : term.code
          const period = `${label}${semester ? `, ${semester}` : ''}`
          return (
            <TimelineItem
              key={term.code}
              tone={periodTone(records)}
              defaultOpen={index === 0}
              toggleLabel={average === null ? t('history.toggle', { period, subjects }) : t('history.toggleAvg', { period, subjects, average })}
              title={
                <>
                  <b className="sp-hist-period">
                    {label}
                    {semester && <span className="sp-hist-semester"> · {semester}</span>}
                  </b>
                  <small className="sp-hist-period-sub">
                    {subjects}
                    {term.is_intensive && <Badge variant="info" size="sm">{t('history.intensive')}</Badge>}
                  </small>
                </>
              }
              meta={
                <span className="sp-hist-period-avg">
                  <small>{t('history.average')}</small>
                  {average === null ? <b>—</b> : <DisplayFigure value={average} decimals={averageDecimals(average)} size="md" />}
                </span>
              }
            >
              <ul className="sp-hist-subjects">
                {records.map((record) => <SubjectRow key={record.legacy_registration_id} record={record} />)}
              </ul>
            </TimelineItem>
          )
        })}
      </Timeline>
    </div>
  )
}
