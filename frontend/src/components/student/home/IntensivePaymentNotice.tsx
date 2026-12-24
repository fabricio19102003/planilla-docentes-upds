import { useStudentIntensiveCourses } from '@/api/hooks/useStudentPortal'
import { LinkButton } from '@/components/student/home/LinkButton'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { homePaymentAction, paymentDue } from '@/lib/studentIntensive'

/** Pending action of Home while a winter/summer course request can be paid. Nothing while loading, on error or when nothing is due. */
export function IntensivePaymentNotice() {
  const t = useStudentT()
  const { data } = useStudentIntensiveCourses()
  const due = data ? paymentDue(data.enrollments, data.document_status, getTodayInBolivia()) : null
  if (!due) return null
  const action = homePaymentAction(due, t)
  return (
    <Alert variant="warning" role="status" className="sph-intensive-due">
      <AlertTitle className="font-bold">{action.title}</AlertTitle>
      <AlertDescription className="text-foreground">
        <p>{action.text}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <LinkButton to={action.to}>{action.cta}</LinkButton>
        </div>
      </AlertDescription>
    </Alert>
  )
}
