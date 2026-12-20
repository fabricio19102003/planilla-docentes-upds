import { Info } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { limitSummary, type StudentIntensiveView } from '@/lib/studentIntensive'

/** The troncal/complementaria rule of the winter and summer courses and what the student already holds. */
export function LimitSummary({ view }: { view: Pick<StudentIntensiveView, 'courses' | 'holdings'> }) {
  const t = useStudentT()
  const summary = limitSummary(view, t)
  if (!summary) return null
  return (
    <Alert variant="info" role="note" data-testid="limit-summary">
      <Info aria-hidden="true" />
      <AlertTitle>{summary.rule}</AlertTitle>
      <AlertDescription>{summary.held}</AlertDescription>
    </Alert>
  )
}
