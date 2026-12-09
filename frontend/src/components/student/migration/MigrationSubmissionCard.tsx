import { CircleCheck, FileText, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'

import { useStudentMigrationSubmissions, useUploadMigrationSubmission } from '@/api/hooks/useStudentMigrationSubmissions'
import { Eyebrow, Sheet } from '@/components/student'
import { RichText } from '@/i18n/student/RichText'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { canUpload, fileProblem, uploadPercent, type SubmissionAlternative } from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/gates.css'
import { AlternativePicker } from './AlternativePicker'
import { DropZone } from './DropZone'
import { SubmissionTimeline } from './SubmissionTimeline'

/** Progress of the upload: a determinate bar when the browser reports the total, an animated one otherwise. */
function UploadProgress({ percent }: { percent: number | null }) {
  const t = useStudentT()
  return (
    <div className="gt-progress" role="progressbar" aria-label={t('msc.uploading')} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent ?? undefined} aria-valuetext={percent === null ? t('msc.uploadingShort') : `${percent}%`} data-indeterminate={percent === null}>
      <span className="gt-progress-fill" style={percent === null ? undefined : { width: `${percent}%` }} />
      <span className="gt-progress-text" aria-hidden="true">{percent === null ? t('msc.uploadingShort') : `${percent}%`}</span>
    </div>
  )
}

/** Animated confirmation shown right after a document reached Registro. */
function UploadSuccess() {
  const t = useStudentT()
  return (
    <div className="gt-success" role="status">
      <span aria-hidden="true" className="gt-success-check">
        <svg viewBox="0 0 52 52" focusable="false"><circle cx="26" cy="26" r="24" /><path d="M15 27l8 8 14-16" /></svg>
      </span>
      <div>
        <p className="gt-success-title">{t('msc.received')}</p>
        <p className="gt-success-text">{t('msc.receivedText')}</p>
      </div>
    </div>
  )
}

function UploadForm({ onDone }: { onDone: () => void }) {
  const t = useStudentT()
  const upload = useUploadMigrationSubmission()
  const [alternative, setAlternative] = useState<SubmissionAlternative | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dropMessage, setDropMessage] = useState<string | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  const problem = dropMessage ?? (file ? fileProblem(file, t) : null)
  const ready = alternative !== null && file !== null && problem === null
  const hint = alternative === null ? t('msc.pickFirst') : file === null ? t('msc.pickFile') : null

  return (
    <form
      className="gt-form"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready || !alternative || !file) return
        setPercent(null)
        upload.mutate({ alternative, file, onProgress: (loaded, total) => setPercent(uploadPercent(loaded, total)) }, { onSuccess: onDone })
      }}
    >
      <AlternativePicker value={alternative} onChange={setAlternative} disabled={upload.isPending} />
      <DropZone file={file} problem={problem} disabled={upload.isPending}
        onFile={(next) => { upload.reset(); setFile(next) }} onDropProblem={setDropMessage} />
      {upload.isPending && <UploadProgress percent={percent} />}
      {upload.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(upload.error, t('msc.uploadError'))}</AlertTitle></Alert>}
      <div>
        <Button type="submit" loading={upload.isPending} disabled={!ready}><FileUp aria-hidden="true" />{t('msc.submit')}</Button>
        {hint && !upload.isPending && <p className="gt-form-hint">{hint}</p>}
      </div>
    </form>
  )
}

/**
 * Upload and follow the migration document that clears a foreign student for re-enrollment. `embedded` (inside the step
 * line, which already names the step and says its status) drops the card's own heading so the status is not repeated.
 */
export function MigrationSubmissionCard({ compact = false, embedded = false }: { compact?: boolean; embedded?: boolean }) {
  const t = useStudentT()
  const query = useStudentMigrationSubmissions()
  const [justSent, setJustSent] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const items = query.data?.items ?? []
  const approved = items.some((item) => item.status === 'aprobado')
  const showForm = query.isSuccess && !approved && canUpload(items) && (!justSent || retrying)

  return (
    <section aria-labelledby={embedded ? undefined : 'migration-submission-title'} aria-label={embedded ? t('msc.title') : undefined} className="gt-card">
      <Sheet depth={2} padding={compact ? 'sm' : 'md'}>
        {!embedded && (
          <header className="gt-head">
            <Eyebrow>{t('migcheck.eyebrow')}</Eyebrow>
            <h2 id="migration-submission-title" className="sp-title gt-title"><FileText aria-hidden="true" className="size-5" />{t('msc.title')}</h2>
          </header>
        )}
        {!approved && (!embedded || canUpload(items)) && (
          <p className="gt-lead">
            <RichText text={t('msc.lead')} />
          </p>
        )}
        {approved && (
          <p className="gt-approved" role="status"><CircleCheck aria-hidden="true" />{t('msc.approved')}</p>
        )}
        {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, t('msc.loadError'))}</AlertTitle></Alert>}
        <div aria-live="polite">{justSent && !retrying && !approved && <UploadSuccess />}</div>
        {items.length > 0 && (
          <SubmissionTimeline items={items} onRetry={() => { setRetrying(true); setJustSent(false); window.setTimeout(() => form.current?.scrollIntoView({ block: 'nearest' }), 0) }} />
        )}
        <div ref={form}>
          {showForm && <UploadForm onDone={() => { setJustSent(true); setRetrying(false) }} />}
        </div>
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="gt-wait">{t('msc.wait')}</p>
        )}
      </Sheet>
    </section>
  )
}
