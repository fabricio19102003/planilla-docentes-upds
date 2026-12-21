import { Link } from 'react-router-dom'

import { Badge } from '@/components/ui/badge'
import { lastPeriodAverage, requestLinkPath, type StudentDetail } from '@/lib/academicRecordsState'
import { accountStatus, requestStatus } from '@/lib/reenrollmentState'

/**
 * What staff need before opening the rest of the file: the semester and the state of the current re-enrollment request (with the
 * way to it), the portal account and the average of the last period.
 */
export function StudentSummaryStrip({ detail }: { detail: StudentDetail }) {
  const portal = accountStatus(detail.account ?? null)
  const request = detail.reenrollment ?? null
  const average = lastPeriodAverage(detail.history)
  return (
    <ul aria-label="Resumen del estudiante" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-2.5 text-sm">
      {request && <li><span className="text-muted-foreground">Semestre </span><span className="font-semibold text-foreground">{request.target_semester}.º</span></li>}
      <li className="flex flex-wrap items-center gap-2">
        {request ? (
          <>
            <span className="text-muted-foreground">Rematrícula {request.term_code}</span>
            <Badge variant={requestStatus(request.status).variant} size="sm">{requestStatus(request.status).label}</Badge>
            <Link to={requestLinkPath(request)} className="font-medium text-info-foreground underline-offset-4 hover:underline">Ver solicitud</Link>
          </>
        ) : <span className="text-muted-foreground">Sin solicitud de rematrícula</span>}
      </li>
      <li className="flex items-center gap-2"><span className="text-muted-foreground">Portal</span><Badge variant={portal.variant} size="sm">{portal.label}</Badge></li>
      {average && <li><span className="text-muted-foreground">Promedio {average.term} </span><span className="font-semibold tabular-nums text-foreground">{average.average}</span></li>}
    </ul>
  )
}
