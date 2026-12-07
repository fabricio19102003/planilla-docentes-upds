import { CircleCheck, CircleX, Hourglass, Info, LogOut, type LucideIcon } from 'lucide-react'

import { DisplayFigure, InfoTip, Meter } from '@/components/student'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { type StudentRecord } from '@/lib/academicRecordsState'
import { classifyRecord, type RecordOutcome } from '@/lib/studentHistorySummary'
import { recordStatusLabel } from '../student-labels'

const OUTCOME_ICON: Record<RecordOutcome, LucideIcon> = {
  approved: CircleCheck,
  failed: CircleX,
  pending: Hourglass,
  withdrawn: LogOut,
}

/** One subject of a period: status icon, name and code, grade figure with its 0-100 meter. Failed subjects are highlighted. */
export function SubjectRow({ record }: { record: StudentRecord }) {
  const t = useStudentT()
  const outcome = classifyRecord(record.status)
  const Icon = OUTCOME_ICON[outcome]
  const grade = (outcome === 'approved' || outcome === 'failed') ? record.grade : null
  const status = recordStatusLabel(record.status, t)
  return (
    <li className="sp-hist-row" data-outcome={outcome}>
      <Icon aria-hidden="true" className="sp-hist-row-icon" />
      <div className="sp-hist-row-name">
        <b>{record.subject_name}</b>
        <span className="sp-hist-row-codes">
          <InfoTip content={t('subject.codeTip')} label={t('subject.codeLabel', { code: record.subject_code })}>
            <button type="button" className="sp-hist-code">{record.subject_code}</button>
          </InfoTip>
          {!record.in_curriculum && (
            <InfoTip content={t('subject.oosTip')} label={t('subject.oosTipLabel')}>
              <button type="button" className="sp-hist-oos"><Info aria-hidden="true" />{t('subject.oos')}</button>
            </InfoTip>
          )}
        </span>
      </div>
      {grade !== null
        ? <Meter value={grade} max={100} label={t('subject.gradeOf', { name: record.subject_name })} valueText={t('subject.gradeText', { grade })} tone={outcome === 'failed' ? 'bad' : 'ok'} className="sp-hist-meter" />
        : <div aria-hidden="true" className="sp-hist-meter-empty" />}
      <div className="sp-hist-grade">
        {grade !== null ? <DisplayFigure value={grade} size="md" /> : <span className="sp-figure" data-size="md" aria-hidden="true">—</span>}
        <small>{status}</small>
      </div>
    </li>
  )
}
