import { Award, ClipboardCheck, GraduationCap, History, TriangleAlert } from 'lucide-react'
import { useMemo } from 'react'

import { useStudentHistory, useStudentMe, useStudentMigrationDocuments, useStudentReenrollment } from '@/api/hooks/useStudentPortal'
import { Eyebrow, GlassCard, GlassStage, InfoTip } from '@/components/student'
import { CareerSheet } from '@/components/student/home/CareerSheet'
import { DataGrid } from '@/components/student/home/DataGrid'
import { heroDateLabel } from '@/components/student/home/home-state'
import { HomeSkeleton } from '@/components/student/home/HomeSkeleton'
import { LinkButton } from '@/components/student/home/LinkButton'
import { MigrationChecklist } from '@/components/student/home/MigrationChecklist'
import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { RequestNotice } from '@/components/student/home/RequestNotice'
import { RequestStepper } from '@/components/student/home/RequestStepper'
import { StatsStrip } from '@/components/student/home/StatsStrip'
import { TodaySheet } from '@/components/student/home/TodaySheet'
import { requestStatusLabel } from '@/components/student/student-labels'
import { useNow } from '@/components/student/use-now'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { RichText } from '@/i18n/student/RichText'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import type { Translate } from '@/i18n/student/core'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import type { ReenrollmentRequest, ReenrollmentWindow } from '@/lib/reenrollmentState'
import { summarizeHistory } from '@/lib/studentHistorySummary'
import { rematriculaCta } from '@/lib/studentHomeState'
import '@/styles/student/home.css'

/** One line about the rematrícula window and the state of the request, built from the real data. */
function heroLead(window: ReenrollmentWindow | null, request: ReenrollmentRequest | null, t: Translate) {
  if (!window) return t('home.noWindow')
  const state = t(window.is_open ? 'home.open' : 'home.closed')
  const closes = window.is_open ? t('home.closes', { date: formatDateInBolivia(window.ends_on) }) : ''
  if (!request) return t('home.notSent', { term: window.term_code, state })
  return <RichText text={t('home.sent', { term: window.term_code, state, status: requestStatusLabel(request.status, t).toLowerCase(), closes })} />
}

export function StudentHomePage() {
  const { t, lang } = useStudentLanguage()
  const me = useStudentMe()
  const view = useStudentReenrollment()
  const historyQuery = useStudentHistory()
  const migration = useStudentMigrationDocuments().data
  const now = useNow()
  const data = view.data
  const request = data?.request
  const summary = useMemo(() => (historyQuery.data ? summarizeHistory(historyQuery.data) : null), [historyQuery.data])
  const semester = data?.eligibility.target_semester
  const statusLabel = request ? requestStatusLabel(request.status, t) : null

  return (
    <>
      <section className="sph-hero" aria-labelledby="sph-hola">
        <div className="sph-hero-copy">
          <Eyebrow>{heroDateLabel(now, lang === 'es' ? 'es-BO' : 'pt-BR')}{semester ? t('home.eyebrowSemester', { n: semester }) : ''}</Eyebrow>
          <h1 id="sph-hola" className="sp-display sph-hola">
            {me.data ? t('home.helloName', { name: me.data.first_names }) : t('home.hello')}
          </h1>
          <p className="sp-lead">{data ? heroLead(data.window, data.request, t) : t('home.welcome')}</p>
          <div className="sph-chips">
            {semester && (
              <InfoTip content={t('home.chip.semesterTip', { n: semester })}>
                <span className="sph-chip sp-pop" tabIndex={0}><GraduationCap aria-hidden="true" />{t('home.chip.semester', { n: semester })}</span>
              </InfoTip>
            )}
            {data && (
              <InfoTip content={data.eligibility.scholarship.average === null ? t('home.chip.scholarshipNone') : t('home.chip.scholarship', { term: data.eligibility.graded_term ?? '', average: data.eligibility.scholarship.average ?? '' })}>
                <span className="sph-chip sp-pop" tabIndex={0}><Award aria-hidden="true" />{data.eligibility.scholarship.label}</span>
              </InfoTip>
            )}
            {me.data?.curriculum_plan && (
              <InfoTip content={t('home.chip.planTip', { plan: me.data.curriculum_plan })}>
                <span className="sph-chip sp-pop" tabIndex={0}><ClipboardCheck aria-hidden="true" />{t('home.chip.plan', { plan: me.data.curriculum_plan })}</span>
              </InfoTip>
            )}
          </div>
          <div className="sph-actions">
            <LinkButton to="/estudiante/rematricula" variant="primary">{rematriculaCta(data?.window, request, t)}</LinkButton>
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
                      <span className="sph-pill sph-pill--on-glass sp-pop" data-tone={request?.status ?? 'none'}>
                        <span aria-hidden="true" className="sph-dot-pulse" />{statusLabel ?? t(data.window?.is_open ? 'home.pill.unsent' : 'home.pill.noRequest')}
                      </span>
                    </div>
                    {data.window || request ? (
                      <RequestStepper
                        status={request?.status}
                        submittedOn={request ? formatDateInBolivia(request.submitted_at) : undefined}
                        handledOn={request?.handled_at ? formatDateInBolivia(request.handled_at) : null}
                        closesOn={data.window?.is_open ? formatDateInBolivia(data.window.ends_on) : null}
                        observationLabel={request?.observation_label}
                      />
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
      {request?.status === 'anulada' && (
        <Alert variant="info">
          <AlertTitle>{t('home.cancelled.title')}</AlertTitle>
          <AlertDescription>{t(data?.window?.is_open ? 'home.cancelled.open' : 'home.cancelled.closed')}</AlertDescription>
        </Alert>
      )}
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
            history={{ summary, isError: historyQuery.isError }}
            eligibility={{ data: data?.eligibility ?? null, isError: view.isError }}
          />
          <div className="sph-row">
            <TodaySheet />
            <CareerSheet
              history={{ summary, isError: historyQuery.isError }}
              eligibility={data?.eligibility ?? null}
              window={data?.window}
            />
          </div>
        </>
      )}
      {migration?.applies && <MigrationChecklist migration={migration} />}
      {migration?.applies && !migration.regularizado && <MigrationSubmissionCard compact />}
      {me.data && <DataGrid data={me.data} />}
    </>
  )
}
