import { Download, Eye } from 'lucide-react'
import { useState } from 'react'

import { openStaffSubmissionFile, useReviewSubmission, useStaffSubmissions } from '@/api/hooks/useMigrationDocuments'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatExpiry } from '@/lib/migrationDocumentsState'
import { decidedBy, isProof, type DecisionSource } from '@/lib/migrationReviewQueue'
import {
  MAX_REASON_LENGTH,
  formatSize,
  reasonProblem,
  staffStatusText,
  submissionBadge,
  type StaffSubmission,
} from '@/lib/migrationSubmissions'
import { apiErrorMessage } from '@/lib/userCredentials'

type Mode = 'approve' | 'reject' | null

function ReviewForm({ item, mode, onClose }: { item: StaffSubmission; mode: 'approve' | 'reject'; onClose: () => void }) {
  const review = useReviewSubmission()
  const [expiresOn, setExpiresOn] = useState('')
  const [issuedOn, setIssuedOn] = useState('')
  const proof = isProof(item.alternative)
  const [reason, setReason] = useState('')
  const problem = mode === 'reject' ? reasonProblem(reason) : null
  return (
    <form
      className="mt-3 grid gap-3 rounded-lg border border-border/60 bg-muted/30 p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (problem) return
        review.mutate(
          mode === 'approve' ? { id: item.id, action: 'approve', expiresOn: expiresOn || null, issuedOn: proof ? issuedOn || null : null } : { id: item.id, action: 'reject', reason },
          { onSuccess: onClose },
        )
      }}
    >
      {mode === 'approve' ? (
        <div className="grid gap-3">
          {proof && (
            <div>
              <Label htmlFor={`issue-${item.id}`}>Fecha de emisión (opcional)</Label>
              <Input id={`issue-${item.id}`} type="date" className="w-48" value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
            </div>
          )}
          <div>
            <Label htmlFor={`expiry-${item.id}`}>Vencimiento (opcional)</Label>
            <Input id={`expiry-${item.id}`} type="date" className="w-48" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
            <p className="mt-1 text-xs text-muted-foreground">
              {proof ? 'Déjalo vacío para calcularlo desde la fecha de emisión o, sin ella, desde la fecha de subida.' : 'Déjalo vacío si el documento no vence.'}
            </p>
          </div>
        </div>
      ) : (
        <div>
          <Label htmlFor={`reason-${item.id}`}>Motivo del rechazo</Label>
          <Textarea id={`reason-${item.id}`} maxLength={MAX_REASON_LENGTH + 50} value={reason} aria-invalid={reason !== '' && problem !== null}
            onChange={(event) => setReason(event.target.value)} />
          {problem && reason !== '' && <p className="mt-1 text-xs text-destructive" role="alert">{problem}</p>}
        </div>
      )}
      {review.isError && <p className="text-sm text-destructive" role="alert">{apiErrorMessage(review.error, 'No se pudo guardar la revisión.')}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={review.isPending} disabled={problem !== null}>{mode === 'approve' ? 'Aprobar' : 'Rechazar'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancelar</Button>
      </div>
    </form>
  )
}

type ListedSubmission = StaffSubmission & { decision_source: DecisionSource | null }

function SubmissionItem({ item, showStudent }: { item: ListedSubmission; showStudent: boolean }) {
  const [mode, setMode] = useState<Mode>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const badge = submissionBadge(item.status)
  const open = (download: boolean) => {
    setFileError(null)
    openStaffSubmissionFile(item.id, download, item.original_name).catch((error) => setFileError(apiErrorMessage(error, 'No se pudo abrir el archivo.')))
  }
  return (
    <li className="rounded-lg border border-border/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showStudent && <p className="text-sm font-medium">{item.student_name} <span className="font-normal text-muted-foreground">· {item.student_document_number}</span></p>}
          <p className="text-sm">{item.alternative_label}</p>
          <p className="text-xs text-muted-foreground">{item.original_name} · {formatSize(item.size_bytes)} · subido el {formatExpiry(item.created_at.slice(0, 10))}</p>
          {item.status !== 'en_revision' && (
            <p className="whitespace-pre-line text-xs text-muted-foreground">
              {staffStatusText(item)}{'\n'}Decidió {decidedBy({ decision_source: item.decision_source, reviewed_by_name: null })}.
            </p>
          )}
        </div>
        <Badge variant={badge.variant}>{badge.label}</Badge>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => open(false)}><Eye aria-hidden="true" />Ver</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => open(true)}><Download aria-hidden="true" />Descargar</Button>
        {item.status === 'en_revision' && mode === null && (
          <>
            <Button type="button" size="sm" onClick={() => setMode('approve')}>Aprobar</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode('reject')}>Rechazar</Button>
          </>
        )}
      </div>
      {fileError && <p className="mt-2 text-xs text-destructive" role="alert">{fileError}</p>}
      {mode && <ReviewForm item={item} mode={mode} onClose={() => setMode(null)} />}
    </li>
  )
}

/** Uploaded migration documents with the review actions; one student when `studentId` is given, otherwise everyone. */
export function SubmissionList({ studentId, emptyText }: { studentId?: number; emptyText: string }) {
  const query = useStaffSubmissions({ studentId })
  const items = query.data ?? []
  return (
    <div className="grid gap-2">
      {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar los documentos subidos.')}</AlertTitle></Alert>}
      {query.isSuccess && items.length === 0 && <p className="text-sm text-muted-foreground">{emptyText}</p>}
      {items.length > 0 && <ul className="grid gap-2">{items.map((item) => <SubmissionItem key={item.id} item={item} showStudent={studentId === undefined} />)}</ul>}
    </div>
  )
}

/** The documents one student uploaded, with approve and reject actions (mounted in the re-enrollment ticket sheet). */
export function SubmissionReview({ studentId }: { studentId: number }) {
  return <SubmissionList studentId={studentId} emptyText="El estudiante todavía no subió documentos migratorios." />
}
