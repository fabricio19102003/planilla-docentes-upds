import { CircleCheck, FileText, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'

import { useStudentMigrationSubmissions, useUploadMigrationSubmission } from '@/api/hooks/useStudentMigrationSubmissions'
import { Eyebrow, Sheet } from '@/components/student'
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
  return (
    <div className="gt-progress" role="progressbar" aria-label="Subiendo tu documento" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent ?? undefined} aria-valuetext={percent === null ? 'Subiendo…' : `${percent}%`} data-indeterminate={percent === null}>
      <span className="gt-progress-fill" style={percent === null ? undefined : { width: `${percent}%` }} />
      <span className="gt-progress-text" aria-hidden="true">{percent === null ? 'Subiendo…' : `${percent}%`}</span>
    </div>
  )
}

/** Animated confirmation shown right after a document reached Registro. */
function UploadSuccess() {
  return (
    <div className="gt-success" role="status">
      <span aria-hidden="true" className="gt-success-check">
        <svg viewBox="0 0 52 52" focusable="false"><circle cx="26" cy="26" r="24" /><path d="M15 27l8 8 14-16" /></svg>
      </span>
      <div>
        <p className="gt-success-title">Documento recibido</p>
        <p className="gt-success-text">Registro lo va a revisar y vas a ver el resultado acá. Cuando lo apruebe, se habilita el pago.</p>
      </div>
    </div>
  )
}

function UploadForm({ onDone }: { onDone: () => void }) {
  const upload = useUploadMigrationSubmission()
  const [alternative, setAlternative] = useState<SubmissionAlternative | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [dropMessage, setDropMessage] = useState<string | null>(null)
  const [percent, setPercent] = useState<number | null>(null)
  const problem = dropMessage ?? (file ? fileProblem(file) : null)
  const ready = alternative !== null && file !== null && problem === null
  const hint = alternative === null ? 'Elegí primero qué documento vas a subir.' : file === null ? 'Elegí el archivo para continuar.' : null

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
      {upload.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(upload.error, 'No pudimos subir el archivo. Probá de nuevo.')}</AlertTitle></Alert>}
      <div>
        <Button type="submit" loading={upload.isPending} disabled={!ready}><FileUp aria-hidden="true" />Subir documento</Button>
        {hint && !upload.isPending && <p className="gt-form-hint">{hint}</p>}
      </div>
    </form>
  )
}

/** Upload and follow the migration document that clears a foreign student for re-enrollment. */
export function MigrationSubmissionCard({ compact = false }: { compact?: boolean }) {
  const query = useStudentMigrationSubmissions()
  const [justSent, setJustSent] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const items = query.data?.items ?? []
  const approved = items.some((item) => item.status === 'aprobado')
  const showForm = query.isSuccess && !approved && canUpload(items) && (!justSent || retrying)

  return (
    <section aria-labelledby="migration-submission-title" className="gt-card">
      <Sheet depth={2} padding={compact ? 'sm' : 'md'}>
        <header className="gt-head">
          <Eyebrow>Estado migratorio</Eyebrow>
          <h2 id="migration-submission-title" className="sp-title gt-title"><FileText aria-hidden="true" className="size-5" />Tu documento migratorio</h2>
        </header>
        {!approved && (
          <p className="gt-lead">
            Para enviar tu rematrícula necesitás un documento migratorio aprobado por Registro. Alcanza con <strong>uno solo</strong> de estos tres.
          </p>
        )}
        {approved && (
          <p className="gt-approved" role="status"><CircleCheck aria-hidden="true" />Tu documento migratorio está aprobado: ya podés enviar tu rematrícula.</p>
        )}
        {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No pudimos cargar tus documentos.')}</AlertTitle></Alert>}
        <div aria-live="polite">{justSent && !retrying && !approved && <UploadSuccess />}</div>
        {items.length > 0 && (
          <SubmissionTimeline items={items} onRetry={() => { setRetrying(true); setJustSent(false); window.setTimeout(() => form.current?.scrollIntoView({ block: 'nearest' }), 0) }} />
        )}
        <div ref={form}>
          {showForm && <UploadForm onDone={() => { setJustSent(true); setRetrying(false) }} />}
        </div>
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="gt-wait">Esperá la respuesta de Registro para poder subir otro documento.</p>
        )}
      </Sheet>
    </section>
  )
}
