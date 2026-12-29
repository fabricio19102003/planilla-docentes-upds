import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useStudentMigrationDocuments } from '@/api/hooks/useMigrationDocuments'
import { SubmissionReview } from '@/components/migration-documents/SubmissionReview'
import { RequiredDocuments } from '@/components/students/MigrationDocumentsCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { formatExpiry, identityBadge, identityKindLabel } from '@/lib/migrationDocumentsState'
import { reviewQueuePath } from '@/lib/migrationReviewQueue'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The identity document of any student: its status, the uploaded files and the way to its review. */
export function IdentityDocumentCard({ studentId, documentNumber, isForeign }: { studentId: number; documentNumber: string; isForeign: boolean }) {
  const query = useStudentMigrationDocuments(studentId)
  const document = query.data?.document
  const badge = document ? identityBadge(document.status) : null
  const reviewPath = document ? reviewQueuePath(document, documentNumber, getTodayInBolivia()) : null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Documento de identidad {badge && <Badge variant={badge.variant}>{badge.label}</Badge>}
        </CardTitle>
        <CardDescription>
          {isForeign
            ? 'El documento migratorio sirve para la rematrícula y los cursos intensivos, y tiene que estar aprobado para completar la rematrícula.'
            : 'La cédula de identidad (anverso y reverso) sirve para la rematrícula y los cursos intensivos, y tiene que estar aprobada para completar la rematrícula.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar los documentos.')}</AlertTitle></Alert>}
        {document && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p>
              <span className="font-medium text-foreground">{identityKindLabel(document.kind)}</span>
              {document.expires_on && <span className="text-muted-foreground"> · vence {formatExpiry(document.expires_on)}</span>}
            </p>
            {reviewPath && (
              <Button size="sm" variant="outline" render={<Link to={reviewPath} />}>Abrir en la revisión de documentos<ArrowRight aria-hidden="true" /></Button>
            )}
          </div>
        )}
        {isForeign && <RequiredDocuments studentId={studentId} />}
        <section aria-labelledby="student-submissions-title" className="space-y-2">
          <h3 id="student-submissions-title" className="text-sm font-semibold">Documentos subidos por el estudiante</h3>
          <SubmissionReview studentId={studentId} />
        </section>
      </CardContent>
    </Card>
  )
}
