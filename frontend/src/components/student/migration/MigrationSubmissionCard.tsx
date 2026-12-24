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
import { CEDULA_ALTERNATIVE, DOCUMENT_COPY, cedulaHint, sideOfError, type DocumentKind, type StudentAlternative } from '@/lib/studentDocument'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/gates.css'
import { AlternativePicker } from './AlternativePicker'
import { DropZone } from './DropZone'
import { SubmissionTimeline } from './SubmissionTimeline'
import { UploadTerms, type AcceptedTerms } from './UploadTerms'

/** Animated confirmation shown right after a document reached Registro. */
function UploadSuccess({ kind }: { kind: DocumentKind }) {
  const t = useStudentT()
  return (
    <div className="gt-success" role="status">
      <span aria-hidden="true" className="gt-success-check">
        <svg viewBox="0 0 52 52" focusable="false"><circle cx="26" cy="26" r="24" /><path d="M15 27l8 8 14-16" /></svg>
      </span>
      <div>
        <p className="gt-success-title">{t('msc.received')}</p>
        <p className="gt-success-text">{t(DOCUMENT_COPY[kind].received)}</p>
      </div>
    </div>
  )
}

/** One side of the upload: its file and why the chosen one was not taken. */
function useSide() {
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  return { file, problem, setFile, setProblem }
}

/** Mounted for one upload: the authorization and the declaration start unchecked every time. */
function UploadForm({ kind, consentVersion, onDone }: { kind: DocumentKind; consentVersion: string; onDone: (id: number) => void }) {
  const t = useStudentT()
  const hintId = useId()
  const cedula = kind === 'cedula'
  const [terms, setTerms] = useState<AcceptedTerms>({ consent: false, declaration: false })
  const upload = useUploadMigrationSubmission()
  const [picked, setPicked] = useState<SubmissionAlternative | null>(null)
  const alternative: StudentAlternative | null = cedula ? CEDULA_ALTERNATIVE : picked
  // The migratory document is one file (the front side); the cédula is both sides, sent together.
  const front = useSide()
  const back = useSide()
  const [percent, setPercent] = useState<number | null>(null)
  const abort = useRef<AbortController | null>(null)
  const sides = cedula ? [front, back] : [front]
  const ready = alternative !== null && sides.every((side) => side.file !== null && side.problem === null) && terms.consent && terms.declaration
  const hint = cedula
    ? cedulaHint({ front: front.file, back: back.file, frontProblem: front.problem, backProblem: back.problem, ...terms }, t)
    : uploadHint({ alternative: picked, file: front.file, problem: front.problem, ...terms }, t)
  const uploadPhase = upload.isPending ? 'uploading' : upload.isError ? 'error' : upload.isSuccess ? 'success' : 'idle'
  const failure = upload.isError ? apiErrorMessage(upload.error, t('msc.uploadError')) : null
  // A refusal that names a side is shown on it; any other one on the first row.
  const failedSide = cedula ? sideOfError(failure) ?? 'front' : 'front'

  // Sends the queued files; also what a row's retry button does.
  const send = () => {
    if (!ready || upload.isPending || alternative === null || front.file === null) return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setPercent(null)
    upload.mutate(
      {
        alternative, file: front.file, fileBack: cedula ? back.file ?? undefined : undefined, consentVersion,
        signal: controller.signal, onProgress: (loaded, total) => setPercent(uploadPercent(loaded, total)),
      },
      { onSuccess: (sent) => onDone(sent.id) },
    )
  }

  const zone = (side: ReturnType<typeof useSide>, name: 'front' | 'back') => {
    const phase = uploadPhase === 'error' && failedSide !== name ? 'idle' : uploadPhase
    return (
      <DropZone file={side.file} percent={percent} problem={side.problem} disabled={upload.isPending}
        phase={phase}
        error={failedSide === name ? failure : null}
        title={cedula ? t(name === 'front' ? 'doc.dropFront' : 'doc.dropBack') : undefined}
        inputLabel={cedula ? t(name === 'front' ? 'doc.inputFront' : 'doc.inputBack') : undefined}
        cameraLabel={cedula ? t(name === 'front' ? 'doc.cameraFront' : 'doc.cameraBack') : undefined}
        // A pasted file goes to the first side still empty.
        acceptsPaste={name === 'front' || front.file !== null}
        onFile={(next) => { upload.reset(); side.setFile(next) }}
        onRemove={() => { abort.current?.abort(); upload.reset(); side.setFile(null); side.setProblem(null) }}
        onRetry={send}
        onProblem={side.setProblem} />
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
      {cedula ? (
        <div className="gt-sides">
          {(['front', 'back'] as const).map((name) => (
            <fieldset key={name} className="gt-side" data-side={name}>
              <legend className="gt-legend">{t(name === 'front' ? 'doc.front' : 'doc.back')}</legend>
              <p className="gt-side-hint">{t(name === 'front' ? 'doc.frontHint' : 'doc.backHint')}</p>
              {zone(name === 'front' ? front : back, name)}
            </fieldset>
          ))}
        </div>
      ) : (
        <>
          <AlternativePicker value={picked} onChange={setPicked} disabled={upload.isPending} />
          {zone(front, 'front')}
        </>
      )}
      {failure && <p className="gt-sr" role="alert">{failure}</p>}
      <UploadTerms kind={kind} value={terms} onChange={setTerms} disabled={upload.isPending} />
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
 * Upload and follow the identity document of the student: the migratory one (foreign) or the cédula, front and back
 * (national). `embedded` (inside the step line, which already names the step and says its status) drops the card's own
 * heading so the status is not repeated.
 */
export function MigrationSubmissionCard({ compact = false, embedded = false }: { compact?: boolean; embedded?: boolean }) {
  const t = useStudentT()
  const query = useStudentMigrationSubmissions()
  const [sentId, setSentId] = useState<number | null>(null)
  const today = getTodayInBolivia(useNow())
  const form = useRef<HTMLDivElement>(null)
  const items = query.data?.items ?? []
  const kind = query.data?.document_kind ?? 'migratorio'
  const copy = DOCUMENT_COPY[kind]
  // A foreign student can also be cleared by documents Registro recorded without an upload.
  const approved = hasApproved(items, today) || query.data?.document_status?.status === 'aprobado'
  // The confirmation lasts while that document waits; the list may not include it yet right after sending.
  const justSent = sentId !== null && (items.find((item) => item.id === sentId)?.status ?? 'en_revision') === 'en_revision'
  const showForm = query.isSuccess && !approved && canUpload(items) && !justSent

  return (
    <section aria-labelledby={embedded ? undefined : 'migration-submission-title'} aria-label={embedded ? t(copy.title) : undefined} className="gt-card">
      <Sheet depth={2} padding={compact ? 'sm' : 'md'}>
        {!embedded && (
          <header className="gt-head">
            <Eyebrow>{t(kind === 'cedula' ? 'enab.document' : 'migcheck.eyebrow')}</Eyebrow>
            <h2 id="migration-submission-title" className="sp-title gt-title"><FileText aria-hidden="true" className="size-5" />{t(copy.title)}</h2>
          </header>
        )}
        {query.isSuccess && !approved && (!embedded || canUpload(items)) && (
          <p className="gt-lead">
            <RichText text={t(copy.lead)} />
          </p>
        )}
        {approved && (
          <p className="gt-approved" role="status"><CircleCheck aria-hidden="true" />{t(copy.approved)}</p>
        )}
        {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, t('msc.loadError'))}</AlertTitle></Alert>}
        <div aria-live="polite">{justSent && <UploadSuccess kind={kind} />}</div>
        {items.length > 0 && (
          <SubmissionTimeline items={items} today={today} onRetry={() => form.current?.scrollIntoView({ block: 'nearest' })} />
        )}
        <div ref={form}>
          {showForm && <UploadForm kind={kind} consentVersion={query.data.consent_version} onDone={setSentId} />}
        </div>
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="gt-wait">{t('msc.wait')}</p>
        )}
      </Sheet>
    </section>
  )
}
