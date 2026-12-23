import { CircleCheck, FileX2, Hourglass } from 'lucide-react'

import { openOwnSubmissionFile } from '@/api/hooks/useStudentMigrationSubmissions'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { alternativeLabel, formatSize, submissionTimeline, type MigrationSubmission } from '@/lib/migrationSubmissions'

const ICONS = { ok: CircleCheck, warn: Hourglass, bad: FileX2 } as const

/** The student's documents newest first, each with its status; a rejected or expired one offers to upload again. */
export function SubmissionTimeline({ items, today, onRetry }: { items: MigrationSubmission[]; today: string; onRetry: () => void }) {
  const t = useStudentT()
  return (
    <ol className="gt-timeline" aria-label={t('tl.label')}>
      {submissionTimeline(items, today, t).map(({ item, tone, title, text, retry }) => {
        const Icon = ICONS[tone]
        return (
          <li key={item.id} className="gt-tl-item" data-tone={tone}>
            <span aria-hidden="true" className="gt-tl-node"><Icon /></span>
            <div className="gt-tl-body">
              <p className="gt-tl-title"><b>{title}</b> · {alternativeLabel(item.alternative, t)}</p>
              {/* In review, the title and the step line above already say it (S3: one status). */}
              {text !== title && tone !== 'warn' && <p className="gt-tl-text">{text}</p>}
              <p className="gt-tl-file">{item.original_name} · {formatSize(item.size_bytes)}</p>
              <div className="gt-tl-actions">
                <Button type="button" size="sm" variant="ghost" onClick={() => void openOwnSubmissionFile(item.id)}>{t('tl.viewFile')}</Button>
                {retry && <Button type="button" size="sm" variant="outline" onClick={onRetry}>{t('tl.retry')}</Button>}
              </div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
