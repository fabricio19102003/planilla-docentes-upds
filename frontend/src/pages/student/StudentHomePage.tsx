import { Award, ClipboardCheck, GraduationCap, History, TriangleAlert } from 'lucide-react'
import { Suspense, useMemo } from 'react'

import { useStudentMigrationSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { useStudentHistoryPayload, useStudentMe, useStudentMigrationDocuments, useStudentReenrollment } from '@/api/hooks/useStudentPortal'
import { Eyebrow, GlassCard, GlassStage, InfoTip } from '@/components/student'
import { CareerSheet } from '@/components/student/home/CareerSheet'
import { DataGrid } from '@/components/student/home/DataGrid'
import { heroDateLabel } from '@/components/student/home/home-state'
import { HomeSkeleton } from '@/components/student/home/HomeSkeleton'
import { LinkButton } from '@/components/student/home/LinkButton'
import { IntensivePaymentNotice } from '@/components/student/home/IntensivePaymentNotice'
import { RequestNotice } from '@/components/student/home/RequestNotice'
import { RequestStepper } from '@/components/student/home/RequestStepper'
import { StatsStrip } from '@/components/student/home/StatsStrip'
import { TodaySheet } from '@/components/student/home/TodaySheet'
import { requestStatusView } from '@/components/student/status'
import { scholarshipName } from '@/components/student/student-labels'
import { useNow } from '@/components/student/use-now'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { RichText } from '@/i18n/student/RichText'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { lazyNamed } from '@/lib/lazyNamed'
import { summarizeHistory } from '@/lib/studentHistorySummary'
import { documentNeeded } from '@/lib/studentDocument'
import { formatDecimal, homeHero } from '@/lib/studentHomeState'
import { waitingPayment } from '@/lib/studentSteps'
import '@/styles/student/home.css'

// Only students with a pending identity document see it; its upload widgets stay out of the portal's first load.
const MigrationSubmissionCard = lazyNamed(() => import('@/components/student/migration/MigrationSubmissionCard'), 'MigrationSubmissionCard')

export function StudentHomePage() {
  const { t, lang } = useStudentLanguage()
  const me = useStudentMe()
  const view = useStudentReenrollment()
  const historyQuery = useStudentHistoryPayload()
  const migration = useStudentMigrationDocuments().data
  const now = useNow()
  const data = view.data
  const request = data?.request
  // Same source as the re-enrollment page: the hero and the steps follow `gates.step`. The submissions only explain a
  // rejected or expired document.
  const needsDocument = documentNeeded(data?.gates.document_status)
  const submissions = useStudentMigrationSubmissions(needsDocument)
  const hero = data ? homeHero(data, submissions.data?.items, t) : null
  const released = request?.seat_released ?? null
  const annulled = request?.annulled_notice ?? null
  // Foreign students keep their standing card; everyone else sees it while the re-enrollment waits for the document.
  const showUpload = (migration?.applies && !migration.regularizado)
    || (needsDocument && (data?.window?.is_open || request?.status === 'por_pagar'))
  const history = historyQuery.data?.history
  const summary = useMemo(() => (history ? summarizeHistory(history) : null), [history])
  const semester = data?.eligibility.target_semester
  // Name and tone from the shared status helper, the same as the re-enrollment page.
  const statusView = request ? requestStatusView(request.status, t) : null
  // A waiting choice reads as its payment card does: pay, do not pay yet, or already registered.
  const statusLabel = (data && waitingPayment(data, t)?.title) ?? statusView?.label ?? null
  const statusTone = statusView?.tone ?? 'none'

  return (
    <>
      <section className="sph-hero" aria-labelledby="sph-hola">
        <div className="sph-hero-copy">
          <Eyebrow>{heroDateLabel(now, lang === 'es' ? 'es-BO' : 'pt-BR')}{semester ? t('home.eyebrowSemester', { n: semester }) : ''}</Eyebrow>
          <h1 id="sph-hola" className="sp-display sph-hola">
            {me.data ? t('home.helloName', { name: me.data.first_names }) : t('home.hello')}
          </h1>
          <p className="sp-lead whitespace-pre-line">{hero ? <RichText text={hero.lead} /> : t('home.welcome')}</p>
          <div className="sph-chips">
            {semester && (
              <InfoTip content={t('home.chip.semesterTip', { n: semester })}>
                <span className="sph-chip sp-pop" tabIndex={0}><GraduationCap aria-hidden="true" />{t('home.chip.semester', { n: semester })}</span>
              </InfoTip>
            )}
            {data && (
              <InfoTip content={data.eligibility.scholarship.average === null ? t('home.chip.scholarshipNone') : t('home.chip.scholarship', { term: data.eligibility.graded_term ?? '', average: formatDecimal(data.eligibility.scholarship.average) })}>
                <span className="sph-chip sp-pop" tabIndex={0}><Award aria-hidden="true" />{scholarshipName(data.eligibility.scholarship.category, t)}</span>
              </InfoTip>
            )}
            {me.data?.curriculum_plan && (
              <InfoTip content={t('home.chip.planTip', { plan: me.data.curriculum_plan })}>
                <span className="sph-chip sp-pop" tabIndex={0}><ClipboardCheck aria-hidden="true" />{t('home.chip.plan', { plan: me.data.curriculum_plan })}</span>
              </InfoTip>
            )}
          </div>
          <div className="sph-actions">
            <LinkButton to={hero?.cta.to ?? '/estudiante/rematricula'} variant="primary">{hero?.cta.label ?? t('cta.view')}</LinkButton>
            <LinkButton to="/estudiante/historial" icon={History}>{t('home.history')}</LinkButton>
          </div>
        </div>
        {(view.isLoading || data) && (
          <aside aria-label={t('home.poster.label')} className="sph-poster-wrap">
            <GlassStage wallpaper="aurora" className="sph-poster">
              <GlassCard className="sph-poster-card" tilt={false}>
                {view.isLoading && (
                  <div role="status" aria-label={t('home.poster.loading')} className="sph-poster-skel">
                    <Skeleton className="sph-skel-line sph-skel-line--short" />
                    <Skeleton className="sph-skel-node" />
                    <Skeleton className="sph-skel-node" />
                    <Skeleton className="sph-skel-node" />
                  </div>
                )}
                {data && (
                  <>
                    <div className="sph-poster-top">
                      <h2 className="sph-poster-title">{data.window ? t('home.poster.title', { term: data.window.term_code }) : t('home.poster.titlePlain')}</h2>
                      <span className="sph-pill sph-pill--on-glass sp-pop" data-tone={statusTone}>
                        <span aria-hidden="true" className="sph-dot-pulse" />{statusLabel ?? t(data.window?.is_open ? 'home.pill.unsent' : 'home.pill.noRequest')}
                      </span>
                    </div>
                    {data.window || request ? (
                      <RequestStepper view={data} submissions={submissions.data?.items} />
                    ) : (
                      <p className="sph-poster-empty">{t('home.noWindow')}</p>
                    )}
                  </>
                )}
              </GlassCard>
            </GlassStage>
          </aside>
        )}
      </section>

      <RequestNotice request={request} />
      <IntensivePaymentNotice />
      {request?.status === 'anulada' && (released ? (
        <Alert variant="warning" role="status">
          <AlertTitle>{t('next.released.title')}</AlertTitle>
          <AlertDescription className="text-foreground">{released}</AlertDescription>
        </Alert>
      ) : annulled ? (
        <Alert variant="warning" role="status">
          <AlertTitle>{t('next.annulled.title')}</AlertTitle>
          <AlertDescription className="text-foreground">{annulled}</AlertDescription>
        </Alert>
      ) : (
        <Alert variant="info">
          <AlertTitle>{t('home.cancelled.title')}</AlertTitle>
          <AlertDescription>{t(data?.window?.is_open ? 'home.cancelled.open' : 'home.cancelled.closed')}</AlertDescription>
        </Alert>
      ))}
      {view.isError && (
        <Alert variant="error" role="alert">
          <TriangleAlert />
          <AlertTitle>{t('home.error.title')}</AlertTitle>
          <AlertDescription>{t('home.error.text')}</AlertDescription>
        </Alert>
      )}

      {view.isLoading ? <HomeSkeleton /> : (
        <>
          <StatsStrip
            history={{ summary, periodAverage: historyQuery.data?.period_average ?? null, isError: historyQuery.isError }}
            eligibility={{ data: data?.eligibility ?? null, isError: view.isError }}
          />
          <div className="sph-row">
            <TodaySheet />
            <CareerSheet
              history={{ summary, isError: historyQuery.isError }}
              eligibility={data?.eligibility ?? null}
              window={(request && request.status !== 'anulada') || data?.gates.step === 'anulada' ? null : data?.window}
            />
          </div>
        </>
      )}
      {showUpload && (
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <MigrationSubmissionCard compact />
        </Suspense>
      )}
      {me.data && <DataGrid data={me.data} />}
    </>
  )
}
