import { CircleCheck, FileText, FileUp } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { useStudentMigrationSubmissions, useUploadMigrationSubmission } from '@/api/hooks/useStudentMigrationSubmissions'
import { Eyebrow, Sheet } from '@/components/student'
import { useNow } from '@/components/student/use-now'
import { RichText } from '@/i18n/student/RichText'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { canUpload, hasApproved, uploadHint, uploadPercent, type SubmissionAlternative } from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/gates.css'
import { AlternativePicker } from './AlternativePicker'
import { DropZone } from './DropZone'
import { SubmissionTimeline } from './SubmissionTimeline'
import { UploadTerms, type AcceptedTerms } from './UploadTerms'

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

/** Mounted for one upload: the authorization and the declaration start unchecked every time. */
function UploadForm({ consentVersion, onDone }: { consentVersion: string; onDone: (id: number) => void }) {
  const t = useStudentT()
  const hintId = useId()
  const [terms, setTerms] = useState<AcceptedTerms>({ consent: false, declaration: false })
  const upload = useUploadMigrationSubmission()
  const [alternative, setAlternative] = useState<SubmissionAlternative | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  const abort = useRef<AbortController | null>(null)
  const ready = alternative !== null && file !== null && problem === null && terms.consent && terms.declaration
  const hint = uploadHint({ alternative, file, problem, ...terms }, t)
  const phase = upload.isPending ? 'uploading' : upload.isError ? 'error' : upload.isSuccess ? 'success' : 'idle'
  const failure = upload.isError ? apiErrorMessage(upload.error, t('msc.uploadError')) : null

  // Sends the queued file; also what the row's retry button does.
  const send = () => {
    if (!ready || upload.isPending) return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setPercent(null)
    upload.mutate(
      { alternative, file, consentVersion, signal: controller.signal, onProgress: (loaded, total) => setPercent(uploadPercent(loaded, total)) },
      { onSuccess: (sent) => onDone(sent.id) },
    )
  }

  return (
    <form
      className="gt-form"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <AlternativePicker value={alternative} onChange={setAlternative} disabled={upload.isPending} />
      <DropZone file={file} phase={phase} percent={percent} error={failure} problem={problem} disabled={upload.isPending}
        onFile={(next) => { upload.reset(); setFile(next) }}
        onRemove={() => { abort.current?.abort(); upload.reset(); setFile(null); setProblem(null) }}
        onRetry={send}
        onProblem={setProblem} />
      {failure && <p className="gt-sr" role="alert">{failure}</p>}
      <UploadTerms value={terms} onChange={setTerms} disabled={upload.isPending} />
      <div>
        <Button type="submit" loading={upload.isPending} disabled={!ready} aria-describedby={hint ? hintId : undefined}>
          <FileUp aria-hidden="true" />{t('msc.submit')}
        </Button>
        {hint && !upload.isPending && <p id={hintId} className="gt-form-hint">{hint}</p>}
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
  const [sentId, setSentId] = useState<number | null>(null)
  const today = getTodayInBolivia(useNow())
  const form = useRef<HTMLDivElement>(null)
  const items = query.data?.items ?? []
  const approved = hasApproved(items, today)
  // The confirmation lasts while that document waits; the list may not include it yet right after sending.
  const justSent = sentId !== null && (items.find((item) => item.id === sentId)?.status ?? 'en_revision') === 'en_revision'
  const showForm = query.isSuccess && !approved && canUpload(items) && !justSent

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
        <div aria-live="polite">{justSent && <UploadSuccess />}</div>
        {items.length > 0 && (
          <SubmissionTimeline items={items} today={today} onRetry={() => form.current?.scrollIntoView({ block: 'nearest' })} />
        )}
        <div ref={form}>
          {showForm && <UploadForm consentVersion={query.data.consent_version} onDone={setSentId} />}
        </div>
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="gt-wait">{t('msc.wait')}</p>
        )}
      </Sheet>
    </section>
  )
}
