import { Info, TriangleAlert } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { nextAction, type NextActionInput } from './reenrollment-view'

/** Top of the page: where the student stands and the one next step, for every case (no window, closed, not sent, pending, observed, done, cancelled). */
export function NextActionPanel(input: NextActionInput) {
  const t = useStudentT()
  const action = nextAction(input, t)
  const critical = action.tone === 'error'
  return (
    <Alert variant={action.tone} role={critical ? 'alert' : 'status'} className={critical ? 'rm-observation' : 'rm-next'} aria-label={t('next.label')}>
      {critical ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />}
      <AlertTitle>{action.title}</AlertTitle>
      <AlertDescription>
        <p>{action.body}</p>
        {action.details.length > 0 && <ul className="rm-next-list">{action.details.map((line) => <li key={line}>{line}</li>)}</ul>}
      </AlertDescription>
    </Alert>
  )
}
