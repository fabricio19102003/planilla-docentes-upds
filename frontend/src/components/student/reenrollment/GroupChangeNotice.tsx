import { ArrowRightLeft } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import type { GroupChange } from '@/lib/studentReenrollmentTypes'
import { groupChangeNotice } from './group-change'

/** «Registro te cambió al grupo M-02 · Mañana» with Registro's reason and the date. Info, not an error: nothing is wrong with the request. */
export function GroupChangeNotice({ change }: { change: GroupChange | null | undefined }) {
  const t = useStudentT()
  const view = groupChangeNotice(change, t)
  if (!view) return null
  return (
    <Alert variant={view.tone} role="status" aria-label={t('groupChange.region')} className="rm-groupchange">
      <ArrowRightLeft aria-hidden="true" />
      <AlertTitle className="font-bold">{view.title}</AlertTitle>
      <AlertDescription className="text-foreground">
        <p>{view.from}</p>
        {view.reason && <p><b>{view.reasonLabel}:</b> {view.reason}</p>}
        {view.date && <p className="text-muted-foreground">{t('groupChange.date')}: {view.date}</p>}
      </AlertDescription>
    </Alert>
  )
}
