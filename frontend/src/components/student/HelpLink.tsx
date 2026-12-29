import { LifeBuoy } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { helpPath, type CategoryKey } from '@/lib/support'

/** Where people get stuck: opens a new consultation with its category already chosen. */
export function HelpLink({ topic }: { topic: CategoryKey }) {
  const t = useStudentT()
  return (
    <Link to={helpPath(topic)} className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-student-accent-text underline underline-offset-4">
      <LifeBuoy aria-hidden="true" className="size-4 shrink-0" />{t('help.link')}
    </Link>
  )
}
