import { Badge } from '@/components/ui/badge'
import { DisplayFigure, Timeline, TimelineItem } from '@/components/student'
import { HistorySummary } from '@/components/student/history/HistorySummary'
import { SubjectRow } from '@/components/student/history/SubjectRow'
import { averageDecimals, periodTone } from '@/components/student/history/history-view'
import { termAverage } from '@/lib/academicRecordsState'
import { semesterLabel, type StudentHistoryPayload } from '@/lib/studentHistorySummary'
import '@/styles/student/history.css'

/** Student portal history: the summary sheet on top, then one collapsible timeline item per period with its subjects. */
export function HistoryTimeline({ history, periodAverage }: { history: StudentHistoryPayload['history']; periodAverage: StudentHistoryPayload['period_average'] }) {
  return (
    <div className="sp-hist">
      <HistorySummary history={history} periodAverage={periodAverage} />
      <Timeline>
        {history.map(({ term, records, studied_semester: studied }, index) => {
          const average = termAverage(records)
          const semester = typeof studied === 'number' ? semesterLabel(studied) : null
          return (
            <TimelineItem
              key={term.code}
              tone={periodTone(records)}
              defaultOpen={index === 0}
              toggleLabel={`${term.name}${semester ? `, ${semester}` : ''}: ${records.length} materia(s)${average === null ? '' : `, promedio ${average}`}`}
              title={
                <>
                  <b className="sp-hist-period">
                    {term.name}
                    {semester && <span className="sp-hist-semester"> · {semester}</span>}
                  </b>
                  <small className="sp-hist-period-sub">
                    {records.length} materia(s)
                    {term.is_intensive && <Badge variant="info" size="sm">Curso intensivo</Badge>}
                  </small>
                </>
              }
              meta={
                <span className="sp-hist-period-avg">
                  <small>Promedio</small>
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
