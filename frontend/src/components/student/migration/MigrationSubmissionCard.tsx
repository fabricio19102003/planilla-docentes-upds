import { CircleCheck, FileText, FileUp, FileX2, Hourglass } from 'lucide-react'
import { useId, useRef, useState } from 'react'

import { openOwnSubmissionFile, useStudentMigrationSubmissions, useUploadMigrationSubmission } from '@/api/hooks/useStudentMigrationSubmissions'
import { Eyebrow, Sheet } from '@/components/student'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  ACCEPT,
  ALTERNATIVES,
  ALTERNATIVE_LABELS,
  MAX_FILE_BYTES,
  canUpload,
  fileProblem,
  formatSize,
  studentStatusText,
  type MigrationSubmission,
  type SubmissionAlternative,
} from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'

const STATUS_ICON = { en_revision: Hourglass, aprobado: CircleCheck, rechazado: FileX2 } as const

function SubmissionItem({ item }: { item: MigrationSubmission }) {
  const Icon = STATUS_ICON[item.status]
  const tone = item.status === 'aprobado' ? 'text-emerald-600' : item.status === 'rechazado' ? 'text-destructive' : 'text-amber-600'
  return (
    <li className="flex items-start gap-3 rounded-lg border border-border/60 p-3">
      <Icon aria-hidden="true" className={`mt-0.5 size-5 shrink-0 ${tone}`} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{ALTERNATIVE_LABELS[item.alternative]}</p>
        <p className={`text-sm ${tone}`}>{studentStatusText(item)}</p>
        <p className="truncate text-xs text-muted-foreground">{item.original_name} · {formatSize(item.size_bytes)}</p>
      </div>
      <Button type="button" size="sm" variant="ghost" onClick={() => void openOwnSubmissionFile(item.id)}>Ver archivo</Button>
    </li>
  )
}

function UploadForm({ onDone }: { onDone: () => void }) {
  const upload = useUploadMigrationSubmission()
  const fileInput = useRef<HTMLInputElement>(null)
  const name = useId()
  const [alternative, setAlternative] = useState<SubmissionAlternative | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const problem = file ? fileProblem(file) : null
  const ready = alternative !== null && file !== null && problem === null

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!ready || !alternative || !file) return
        upload.mutate({ alternative, file }, { onSuccess: onDone })
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">¿Qué documento vas a subir?</legend>
        {ALTERNATIVES.map((value) => (
          <label key={value} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border/60 p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5">
            <input type="radio" name={name} className="mt-1" checked={alternative === value} onChange={() => setAlternative(value)} />
            <span>{ALTERNATIVE_LABELS[value]}</span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-1">
        <label htmlFor={`${name}-file`} className="text-sm font-medium">Foto o PDF del documento</label>
        <input id={`${name}-file`} ref={fileInput} type="file" accept={ACCEPT} className="text-sm"
          onChange={(event) => { upload.reset(); setFile(event.target.files?.[0] ?? null) }} />
        <p className="text-xs text-muted-foreground">PDF, JPG, PNG o WebP de hasta {formatSize(MAX_FILE_BYTES)}. Que se lea bien y esté completo.</p>
        {problem && <p className="text-sm text-destructive" role="alert">{problem}</p>}
      </div>
      {upload.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(upload.error, 'No pudimos subir el archivo. Probá de nuevo.')}</AlertTitle></Alert>}
      <div>
        <Button type="submit" loading={upload.isPending} disabled={!ready}><FileUp aria-hidden="true" />Subir documento</Button>
      </div>
    </form>
  )
}

/** Upload and follow the migration document that clears a foreign student for re-enrollment. */
export function MigrationSubmissionCard({ compact = false }: { compact?: boolean }) {
  const query = useStudentMigrationSubmissions()
  const [justSent, setJustSent] = useState(false)
  const items = query.data?.items ?? []
  const approved = items.some((item) => item.status === 'aprobado')

  return (
    <section aria-labelledby="migration-submission-title">
      <Sheet depth={2} padding={compact ? 'sm' : 'md'}>
        <header className="mb-3 grid gap-2">
          <Eyebrow>Estado migratorio</Eyebrow>
          <h2 id="migration-submission-title" className="sp-title flex items-center gap-2"><FileText aria-hidden="true" className="size-5" />Tu documento migratorio</h2>
        </header>
        {!approved && (
          <p className="mb-3 text-sm">
            Para enviar tu rematrícula necesitás un documento migratorio aprobado por Registro. Alcanza con <strong>uno solo</strong> de estos tres:
          </p>
        )}
        {!approved && !compact && (
          <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {ALTERNATIVES.map((value) => <li key={value}>{ALTERNATIVE_LABELS[value]}</li>)}
          </ul>
        )}
        {approved && <p className="mb-3 text-sm text-emerald-700">Tu documento migratorio está aprobado: ya podés enviar tu rematrícula.</p>}
        {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No pudimos cargar tus documentos.')}</AlertTitle></Alert>}
        {items.length > 0 && <ul className="mb-4 grid gap-2" aria-label="Documentos subidos">{items.map((item) => <SubmissionItem key={item.id} item={item} />)}</ul>}
        {justSent && <p className="mb-3 text-sm" role="status">Recibimos tu documento. Registro lo va a revisar.</p>}
        {query.isSuccess && !approved && canUpload(items) && <UploadForm onDone={() => setJustSent(true)} />}
        {query.isSuccess && !approved && !canUpload(items) && !justSent && (
          <p className="text-sm text-muted-foreground">Esperá la respuesta de Registro para poder subir otro documento.</p>
        )}
      </Sheet>
    </section>
  )
}
