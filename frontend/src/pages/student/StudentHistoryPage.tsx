import { GraduationCap, History } from 'lucide-react'

import { useStudentHistoryPayload } from '@/api/hooks/useStudentPortal'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { Eyebrow } from '@/components/student/Eyebrow'
import { HistoryTimeline } from '@/components/student/history/HistoryTimeline'
import '@/styles/student/history.css'

export function StudentHistoryPage() {
  const history = useStudentHistoryPayload()
  const t = useStudentT()
  return (
    <>
      <PageHeader as="h1" className="sp-hist-head"
        breadcrumb={<Eyebrow icon={<GraduationCap />}>{t('history.eyebrow')}</Eyebrow>}
        title={t('nav.history')}
        description={t('history.lead')}
      />
      {history.isError && <Alert variant="error" role="alert"><AlertTitle>{t('history.loadError')}</AlertTitle></Alert>}
      {!history.isError && !history.data && (
        <div role="status" aria-label={t('history.loading')} className="space-y-4">
          <Skeleton className="h-56 w-full rounded-3xl" />
          <Skeleton className="ml-12 h-[4.5rem] w-auto rounded-3xl" />
          <Skeleton className="ml-12 h-[4.5rem] w-auto rounded-3xl" />
        </div>
      )}
      {history.data?.history.length === 0 && (
        <EmptyState illustration="empty-box" icon={History} title={t('history.emptyTitle')} description={t('history.emptyText')} />
      )}
      {history.data && history.data.history.length > 0 && <HistoryTimeline history={history.data.history} periodAverage={history.data.period_average} />}
    </>
  )
}
