import { Camera, CircleCheck, FileText } from 'lucide-react'
import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'

import { STUDENT_TOKEN_KEY } from '@/api/studentClient'
import { useStudentMigrationSubmissions, useUploadMigrationSubmission } from '@/api/hooks/useStudentMigrationSubmissions'
import { Eyebrow, Sheet } from '@/components/student'
import { useNow } from '@/components/student/use-now'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { RichText } from '@/i18n/student/RichText'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { documentDraft } from '@/lib/documentDraft'
import { flowHint, flowSteps, historyTrail, resumeStep, type FlowState } from '@/lib/documentFlow'
import { lazyNamed } from '@/lib/lazyNamed'
import { canUpload, hasApproved, uploadPercent } from '@/lib/migrationSubmissions'
import { CEDULA_ALTERNATIVE, DOCUMENT_COPY, type DocumentKind } from '@/lib/studentDocument'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/gates.css'
import { SubmissionTimeline } from './SubmissionTimeline'
import { useFlowHistory } from './useFlowHistory'

const DocumentFlow = lazyNamed(() => import('./DocumentFlow'), 'DocumentFlow')

/** Animated confirmation shown right after a document reached Registro. */
function UploadSuccess({ kind, titleRef }: { kind: DocumentKind; titleRef: RefObject<HTMLParagraphElement | null> }) {
  const t = useStudentT()
  return (
    <div className="gt-success" role="status">
      <span aria-hidden="true" className="gt-success-check">
        <svg viewBox="0 0 52 52" focusable="false"><circle cx="26" cy="26" r="24" /><path d="M15 27l8 8 14-16" /></svg>
      </span>
      <div>
        <p ref={titleRef} tabIndex={-1} className="gt-success-title">{t('msc.received')}</p>
        <p className="gt-success-text">{t(DOCUMENT_COPY[kind].received)}</p>
      </div>
    </div>
  )
}

/**
 * Upload and follow the identity document of the student: the migratory one (foreign) or the cédula (national). The
 * card says what is needed and opens the guided upload. `embedded` (inside the step line, which already names the step
 * and says its status) drops the card's own heading so the status is not repeated.
 */
export function MigrationSubmissionCard({ compact = false, embedded = false }: { compact?: boolean; embedded?: boolean }) {
  const t = useStudentT()
  const query = useStudentMigrationSubmissions()
  const upload = useUploadMigrationSubmission()
  const draft = useSyncExternalStore(documentDraft.subscribe, documentDraft.get)
  const history = useFlowHistory()
  const today = getTodayInBolivia(useNow())
  const opener = useRef<HTMLButtonElement>(null)
  const successTitle = useRef<HTMLParagraphElement>(null)
  const closing = useRef(false)
  const [used, setUsed] = useState(false)
  if (history.flow && !used) setUsed(true)

  const items = query.data?.items ?? []
  const kind = query.data?.document_kind ?? 'migratorio'
  const copy = DOCUMENT_COPY[kind]
  // A foreign student can also be cleared by documents Registro recorded without an upload.
  const approved = hasApproved(items, today) || query.data?.document_status?.status === 'aprobado'
  // The confirmation lasts while that document waits; the list may not include it yet right after sending.
  const justSent = draft.sentId !== null && (items.find((item) => item.id === draft.sentId)?.status ?? 'en_revision') === 'en_revision'
  const showForm = query.isSuccess && !approved && canUpload(items) && !justSent

  const alternative = kind === 'cedula' ? CEDULA_ALTERNATIVE : draft.alternative
  const sides = query.data?.alternatives.find((option) => option.value === alternative)?.sides ?? null
  const state: FlowState = {
    kind, alternative, sides, consent: draft.consent, declaration: draft.declaration,
    files: { front: draft.files.front !== null, back: draft.files.back !== null },
  }
  const started = draft.alternative !== null || draft.files.front !== null || draft.files.back !== null

  useEffect(() => documentDraft.claim(localStorage.getItem(STUDENT_TOKEN_KEY)), [])

  // Sent, approved or in review: the flow has nothing left to ask, so its history entries are left behind once.
  const stale = query.isSuccess && !showForm && history.flow !== null
  useEffect(() => {
    if (!stale) closing.current = false
    else if (!closing.current) {
      closing.current = true
      history.close()
    }
  }, [stale, history])

  useEffect(() => {
    if (justSent) successTitle.current?.focus({ preventScroll: false })
  }, [justSent])

  const start = () => history.open(historyTrail(resumeStep(state), flowSteps(kind, sides)))
  const send = () => {
    const front = draft.files.front?.file
    if (!query.data || flowHint(state) !== null || alternative === null || !front) return
    const fileBack = sides === 2 ? draft.files.back?.file : undefined
    void documentDraft.send(
      () => upload.mutateAsync({
        alternative, file: front, fileBack, consentVersion: query.data.consent_version,
        onProgress: (loaded, total) => documentDraft.progress(uploadPercent(loaded, total)),
      }),
      (error) => apiErrorMessage(error, t('msc.uploadError')),
    )
  }

  const needs = [t(kind === 'cedula' ? 'docflow.need.cedula' : 'docflow.need.choose'), t('docflow.need.terms'), t('docflow.need.send')]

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
        <div aria-live="polite">{justSent && <UploadSuccess kind={kind} titleRef={successTitle} />}</div>
        {items.length > 0 && <SubmissionTimeline items={items} today={today} onRetry={start} />}
        {showForm && (
          <div className="gt-start">
            <ol className="gt-need">
              {needs.map((need, index) => <li key={need}><span aria-hidden="true">{index + 1}</span>{need}</li>)}
            </ol>
            {draft.failure && !history.flow && <p className="gt-upload-problem" role="alert">{draft.failure}</p>}
            <Button ref={opener} type="button" className="gt-start-button" onClick={start}>
              <Camera aria-hidden="true" />{draft.sending ? t('docflow.sending.unknown') : t(started ? 'docflow.resume' : 'docflow.open')}
            </Button>
          </div>
        )}
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="gt-wait">{t('msc.wait')}</p>
        )}
      </Sheet>
      {used && query.data && (
        <Suspense fallback={null}>
          <DocumentFlow open={history.flow !== null && showForm} step={history.flow?.step ?? 'review'} depth={history.flow?.depth ?? 0}
            kind={kind} alternatives={query.data.alternatives} state={state} draft={draft}
            onGo={history.go} onBack={history.back} onClose={history.close} onSend={send}
            finalFocus={() => successTitle.current ?? opener.current ?? false} />
        </Suspense>
      )}
    </section>
  )
}
