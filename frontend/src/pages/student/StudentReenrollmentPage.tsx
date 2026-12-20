import { useState } from 'react'

import { useStudentMigrationSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { useCancelReenrollment, useStudentIntensiveCourses, useStudentMe, useStudentReenrollment, useSubmitReenrollment, type StudentProfile, type StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { PageHeader } from '@/components/shared/PageHeader'
import { Eyebrow, Sheet, ThermalLoader } from '@/components/student'
import { StudentConfirmDialog } from '@/components/student/StudentConfirmDialog'
import { BlockedSubjects } from '@/components/student/reenrollment/BlockedSubjects'
import { ReceiptTicket } from '@/components/student/reenrollment/ReceiptTicket'
import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { EnablementTracker, RequestLockedNotice } from '@/components/student/reenrollment/EnablementTracker'
import { NextActionPanel } from '@/components/student/reenrollment/NextActionPanel'
import { GroupCards } from '@/components/student/reenrollment/GroupCards'
import { RmSection } from '@/components/student/reenrollment/RmSection'
import { CompletedView } from '@/components/student/reenrollment/CompletedView'
import { GroupChangeNotice } from '@/components/student/reenrollment/GroupChangeNotice'
import { ReviewLockNotice } from '@/components/student/reenrollment/ReviewLockNotice'
import { ReviewSummary } from '@/components/student/reenrollment/ReviewSummary'
import { StatusFlow } from '@/components/student/reenrollment/StatusFlow'
import { SubjectChoice } from '@/components/student/reenrollment/SubjectChoice'
import { SubmitBar } from '@/components/student/reenrollment/SubmitBar'
import { SummarySheet } from '@/components/student/reenrollment/SummarySheet'
import { useReenrollmentChoice, type ReenrollmentChoiceState } from '@/components/student/reenrollment/use-reenrollment-choice'
import { cancelRequestSummary, canCancelRequest, chosenSummary, confirmSubmitSummary, enablementSteps, firstChoiceClash, gatesLockRequest, requestFlow, semesterEstimate, submitKind, type SubmitKind } from '@/components/student/reenrollment/reenrollment-view'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { choiceProblem } from '@/lib/reenrollmentChoice'
import { planLines, requestLocked } from '@/lib/reenrollmentPlans'
import { formatBs } from '@/lib/reenrollmentState'
import { buildSubmission, shiftLabel, submissionProblem } from '@/lib/studentPortalState'
import type { StudentCourse } from '@/lib/studentIntensive'
import { buildReceipt } from '@/lib/studentReceipt'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/reenrollment.css'

interface FormProps {
  view: StudentReenrollment
  student: StudentProfile | undefined
  /** The intensive courses offered to the student (empty while they load): a blocked subject links to one for its prerequisite. */
  courses: StudentCourse[]
  /** The subject choice, its plans and its quote; it lives above the keyed Form with the payment card that reads the same plans. */
  selection: ReenrollmentChoiceState
  /** The mutation lives above the keyed Form: the refetch after a send remounts this component. */
  submit: ReturnType<typeof useSubmitReenrollment>
  onSend: (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => void
}

function Form({ view, student, courses, selection, submit, onSend }: FormProps) {
  const t = useStudentT()
  const [confirming, setConfirming] = useState(false)
  const [mainGroup, setMainGroup] = useState<number | null>(view.request?.main_group.id ?? null)
  const { eligibility, request } = view
  const { choice, plans, shown } = selection
  // While Registro reviews the request the group and the subjects are read-only: the way to change them is to cancel it.
  const reviewing = requestLocked(request)
  const locked = !view.window?.is_open || request?.status === 'realizada' || reviewing
  const receipt = buildReceipt({
    eligibility: { ...shown, target_semester: eligibility.target_semester }, choice, plans,
    termCode: view.window?.term_code, studentName: student?.full_name, documentNumber: student?.document_number,
  }, t)
  const estimate = semesterEstimate(plans, t)
  const problem = submissionProblem(view, mainGroup, t) ?? choiceProblem(choice, shown, t)
  // Only the main group's own blocks can clash here: the extra subjects get their group from Registro.
  const clash = locked ? null : firstChoiceClash(view.main_groups.find((group) => group.id === mainGroup), {}, view.groups_by_semester, t)
  const blocked = eligibility.blocked ?? []
  const mainOption = view.main_groups.find((group) => group.id === mainGroup)
  const extraLines = [
    ...shown.recursado.filter((subject) => subject.code && choice.recursado.includes(subject.code)).map((subject) => t('rm.extraLine.recursado', { name: subject.name })),
    ...shown.pending.map((subject) => t('rm.extraLine.pendiente', { name: subject.name })),
  ]
  const planText = planLines(plans, t).map((line) => `${line.label}: ${line.formula}`).join('; ')
  const kind = submitKind(request)
  const extraCount = choice.recursado.length + shown.pending.length

  return (
    <form className="rm-form" onSubmit={(event) => {
      event.preventDefault()
      if (mainGroup !== null && !problem) setConfirming(true)
    }}>
      <div className="rm-grid">
        <div className="rm-main">
          {reviewing && <ReviewLockNotice />}
          {/* While Registro reviews the request nothing can change: the student reads what was sent instead of a form to fill. */}
          {reviewing && request ? <ReviewSummary request={request} mainGroups={view.main_groups} /> : (
            <>
              <RmSection fieldset id="rm-group" title={t('rm.groupTitle', { n: eligibility.target_semester ?? '' })}
                description={t('rm.groupDesc')} disabled={locked}>
                <GroupCards groups={view.main_groups} mainGroup={mainGroup} onChange={setMainGroup} disabled={locked} />
              </RmSection>
              <SubjectChoice disabled={locked} shown={shown} choice={choice} targetSemester={eligibility.target_semester}
                items={request?.items ?? []} problem={selection.problem} notice={selection.notice} onToggle={selection.toggle} />
              {blocked.length > 0 && (
                <BlockedSubjects subjects={blocked} courses={courses} recursado={shown.recursado} pending={shown.pending}
                  known={[...shown.regular, ...shown.recursado, ...shown.pending]} />
              )}
            </>
          )}
        </div>
        <aside className="rm-side" aria-label={t('sum.aside')}>
          <SummarySheet plans={plans} updating={selection.updating} error={selection.error}>
            <ReceiptTicket receipt={receipt} />
          </SummarySheet>
        </aside>
      </div>

      {clash && <Alert variant="error" role="alert"><AlertTitle>{clash}</AlertTitle></Alert>}
      {submit.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(submit.error, t('rm.sendError'))}</AlertTitle></Alert>}
      {submit.isPending && (
        // R3 as a panel: centered over the page, above the bottom bar, while the request is on its way.
        <div className="rm-sending">
          <Sheet depth={3} padding="md" className="rm-sending-card">
            <ThermalLoader label={t('rm.sending')} />
            <div className="rm-sending-text" aria-hidden="true">
              <p>{t('rm.sending')}</p>
              <p>{t('rm.sendingNote')}</p>
            </div>
          </Sheet>
        </div>
      )}
      {!locked && (
        <SubmitBar state={request ? t('sbar.request', { status: requestFlow(request.status, t).label.toLowerCase() }) : t('sbar.new')}
          summary={chosenSummary(view.main_groups.find((group) => group.id === mainGroup), extraCount, t)}
          total={plans ? formatBs(estimate.total) : '—'} problem={problem ?? clash} loading={submit.isPending}
          label={t(request && request.status !== 'anulada' ? 'confirm.save' : 'confirm.send')} />
      )}
      <StudentConfirmDialog
        summary={confirming ? confirmSubmitSummary({
          kind, semester: eligibility.target_semester,
          groupLabel: mainOption ? `${mainOption.code} · ${shiftLabel(mainOption.shift, t)}` : t('chosen.none'),
          extras: extraLines, total: formatBs(estimate.total), plan: planText || null,
        }, t) : null}
        cancelLabel={t('rm.back')}
        onConfirm={() => {
          setConfirming(false)
          if (mainGroup !== null) onSend(buildSubmission(mainGroup, choice), kind)
        }}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}

export function StudentReenrollmentPage() {
  const t = useStudentT()
  const view = useStudentReenrollment()
  // The choice is kept in the browser per student: wait for the profile (already cached by the layout) before building the form.
  const me = useStudentMe()
  const window = view.data?.window
  const request = view.data?.request
  const semester = view.data?.eligibility.target_semester
  // A completed request reads as final: no window dates or deadline to edit before.
  const done = request?.status === 'realizada'

  return (
    <>
      <PageHeader as="h1" className="rm-head"
        breadcrumb={semester != null ? <Eyebrow>{t('home.chip.semester', { n: semester })}</Eyebrow> : undefined}
        title={window ? t('home.poster.title', { term: window.term_code }) : t('home.poster.titlePlain')}
        description={done ? undefined : window ? t('rm.window', { from: formatDateInBolivia(window.starts_on), to: formatDateInBolivia(window.ends_on) }) : t('rm.windowNone')}
      />
      {view.isError && <Alert variant="error" role="alert"><AlertTitle>{t('rm.loadError')}</AlertTitle></Alert>}
      {!view.isError && (!view.data || me.isLoading) && (
        <div role="status" aria-label={t('rm.loading')} className="rm-skeleton">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <div className="rm-skeleton-grid">
            <Skeleton className="h-36 rounded-2xl" />
            <Skeleton className="h-36 rounded-2xl" />
          </div>
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      )}
      {view.data && !me.isLoading && <ReenrollmentContent view={view.data} student={me.data} />}
    </>
  )
}

function CancelRequest({ view }: { view: StudentReenrollment }) {
  const t = useStudentT()
  const cancel = useCancelReenrollment()
  const [confirming, setConfirming] = useState(false)
  const { request, window } = view
  if (!request) return null
  return (
    <>
      {canCancelRequest(request.status, window?.is_open ?? false) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t('rm.cancelAsk')}</p>
          <Button type="button" variant="outline" onClick={() => { cancel.reset(); setConfirming(true) }}>{t('rm.cancelButton')}</Button>
        </div>
      )}
      {cancel.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(cancel.error, t('rm.cancelError'))}</AlertTitle></Alert>}
      <StudentConfirmDialog
        summary={confirming ? cancelRequestSummary(request, t) : null}
        pending={cancel.isPending}
        cancelLabel={t('rm.back')}
        onConfirm={() => cancel.mutate(undefined, { onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

function ReenrollmentContent({ view, student }: { view: StudentReenrollment; student: StudentProfile | undefined }) {
  const t = useStudentT()
  const { window, request, eligibility, payment, gates } = view
  const submit = useSubmitReenrollment()
  const selection = useReenrollmentChoice(view, student?.id)
  const blocked = eligibility.blocked ?? []
  const intensive = useStudentIntensiveCourses(blocked.length > 0)
  const [sent, setSent] = useState<SubmitKind | null>(null)
  const send = (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => {
    setSent(null)
    // The choice is kept only until the request is sent: from then on the request holds it.
    submit.mutate(payload, { onSuccess: () => { setSent(kind); selection.clearStored() } })
  }
  const submissions = useStudentMigrationSubmissions(gates.is_foreign)
  const enablement = enablementSteps(
    { ...view, windowEnds: window?.is_open ? formatDateInBolivia(window.ends_on) : undefined }, submissions.data?.items, t,
  )
  const gateLocked = gatesLockRequest(enablement, { window, request })
  const requestStep = enablement.steps.at(-1)
  const done = request?.status === 'realizada'
  const panel = {
    window, windowEnds: window ? formatDateInBolivia(window.ends_on) : undefined,
    paymentStatus: payment?.status, paymentReasons: payment?.reasons,
  }
  return (
    <>
      {/* One status block: the request status, the next action and the status line. An observed request leads the page. */}
      {request && (
        <NextActionPanel {...panel} request={request} justSent={sent} onDismissSent={() => setSent(null)}>
          <StatusFlow request={request} window={window} />
        </NextActionPanel>
      )}
      {request && !done && <GroupChangeNotice change={request.group_change} />}
      {window && !done && (
        <EnablementTracker enablement={enablement} payment={payment}
          quote={{ plans: selection.plans, due: selection.quoteDue, updating: selection.updating, error: selection.error }} />
      )}
      {!window && gates.is_foreign && !done && <MigrationSubmissionCard />}
      {/* While the window is open the tracker's request step says what to do and until when; the panel would repeat it. */}
      {!request && !gateLocked && !window?.is_open && <NextActionPanel {...panel} request={null} />}
      <CancelRequest view={view} />
      {eligibility.target_semester === null
        ? <Alert variant="warning"><AlertTitle>{t('sub.noHistory')}</AlertTitle></Alert>
        : done && request ? <CompletedView request={request} mainGroups={view.main_groups} payment={payment} />
        : gateLocked && requestStep ? <RequestLockedNotice step={requestStep} />
        : window && <Form key={request?.submitted_at ?? 'new'} view={view} student={student} courses={intensive.data?.courses ?? []} selection={selection} submit={submit} onSend={send} />}
    </>
  )
}
