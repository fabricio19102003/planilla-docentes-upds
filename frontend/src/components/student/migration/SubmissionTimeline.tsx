import { CircleCheck, FileX2, Hourglass } from 'lucide-react'

import { openOwnSubmissionFile } from '@/api/hooks/useStudentMigrationSubmissions'
import { Button } from '@/components/ui/button'
import { ALTERNATIVE_LABELS, formatSize, submissionTimeline, type MigrationSubmission } from '@/lib/migrationSubmissions'

const ICONS = { ok: CircleCheck, warn: Hourglass, bad: FileX2 } as const

/** The student's documents newest first, each with its status; a rejected one offers to upload again. */
export function SubmissionTimeline({ items, onRetry }: { items: MigrationSubmission[]; onRetry: () => void }) {
  return (
    <ol className="gt-timeline" aria-label="Documentos subidos">
      {submissionTimeline(items).map(({ item, tone, title, text, retry }) => {
        const Icon = ICONS[tone]
        return (
          <li key={item.id} className="gt-tl-item" data-tone={tone}>
            <span aria-hidden="true" className="gt-tl-node"><Icon /></span>
            <div className="gt-tl-body">
              <p className="gt-tl-title"><b>{title}</b> · {ALTERNATIVE_LABELS[item.alternative]}</p>
              <p className="gt-tl-text">{text}</p>
              <p className="gt-tl-file">{item.original_name} · {formatSize(item.size_bytes)}</p>
              <div className="gt-tl-actions">
                <Button type="button" size="sm" variant="ghost" onClick={() => void openOwnSubmissionFile(item.id)}>Ver archivo</Button>
                {retry && <Button type="button" size="sm" variant="outline" onClick={onRetry}>Volver a subir</Button>}
              </div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
