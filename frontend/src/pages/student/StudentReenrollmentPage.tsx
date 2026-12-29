import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { useStudentMigrationSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { useCancelReenrollment, useStudentIntensiveCourses, useStudentMe, useStudentReenrollment, useSubmitReenrollment, type StudentProfile, type StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { PageHeader } from '@/components/shared/PageHeader'
import { Eyebrow, Sheet, ThermalLoader } from '@/components/student'
import { StudentConfirmDialog } from '@/components/student/StudentConfirmDialog'
import { useNow } from '@/components/student/use-now'
import { BlockedSubjects } from '@/components/student/reenrollment/BlockedSubjects'
import { ChangesSection } from '@/components/student/reenrollment/ChangesSection'
import { ReceiptTicket } from '@/components/student/reenrollment/ReceiptTicket'
import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { EnablementTracker } from '@/components/student/reenrollment/EnablementTracker'
import { NextActionPanel } from '@/components/student/reenrollment/NextActionPanel'
import { PaymentStatusCard } from '@/components/student/reenrollment/PaymentStatusCard'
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
import { cancelRequestSummary, chosenSummary, confirmSubmitSummary, enablementSteps, firstChoiceClash, requestFlow, semesterEstimate, sentNotice, submitKind, type SubmitKind } from '@/components/student/reenrollment/reenrollment-view'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { choiceProblem } from '@/lib/reenrollmentChoice'
import { planLines, requestLocked } from '@/lib/reenrollmentPlans'
import { formatBs } from '@/lib/reenrollmentState'
import { firstPaymentTotal } from '@/lib/studentSteps'
import { documentNeeded } from '@/lib/studentDocument'
import { buildSubmission, shiftLabel, submissionProblem } from '@/lib/studentPortalState'
import type { StudentCourse } from '@/lib/studentIntensive'
import { buildReceipt } from '@/lib/studentReceipt'
import { seatEndsOn, termOverText } from '@/lib/studentSteps'
import { HelpLink } from '@/components/student/HelpLink'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/reenrollment.css'

interface FormProps {
  view: StudentReenrollment
  student: StudentProfile | undefined
  /** The intensive courses offered to the student (empty while they load): a blocked subject links to one for its prerequisite. */
  courses: StudentCourse[]
  /** The subject choice, its plans and its quote; it lives above the keyed Form with the payment card that reads the same plans. */
  selection: ReenrollmentChoiceState
  /** The student may change the group and the subjects; otherwise the saved request is read only. */
  choosing: boolean
  /** The mutation lives above the keyed Form: the refetch after saving remounts this component. */
  submit: ReturnType<typeof useSubmitReenrollment>
  onSend: (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => void
}

/** Until when the seat is kept: the term already running, or the one a new choice starts; null while it is stopped. */
function seatUntil(view: StudentReenrollment, today: string): string | null | undefined {
  const { gates, request, window } = view
  if (gates.is_foreign && gates.document_status === 'en_revision') return null
  if (request?.status === 'por_pagar') {
    const last = request.seat?.term_ends_on
    // A day already gone promises nothing.
    return !last ? null : last < today ? undefined : formatDateInBolivia(last)
  }
  if (!window?.seat_days || !window.payment_deadline) return undefined
  return formatDateInBolivia(seatEndsOn(today, window.seat_days, window.payment_deadline))
}

function Form({ view, student, courses, selection, choosing, submit, onSend }: FormProps) {
  const t = useStudentT()
  const [confirming, setConfirming] = useState(false)
  const [mainGroup, setMainGroup] = useState<number | null>(view.request?.main_group.id ?? null)
  const { eligibility, request } = view
  const { choice, plans, shown, firstPayment, review } = selection
  const today = getTodayInBolivia(useNow())
  // While Registro reviews the request the group and the subjects are read-only.
  const reviewing = requestLocked(request)
  const locked = !choosing || !view.window?.is_open || reviewing
  const saved = request && request.status !== 'anulada' ? request : null
  const observed = saved?.status === 'observada'
  const kept = choosing ? seatUntil(view, today) : undefined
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
  const over = saved?.status === 'por_pagar' ? termOverText(saved.seat, t) : null
  const hold = review ? { title: t('due.hold'), text: review } : over ? { title: t('due.over'), text: over } : null
  const payNow = over ? null : firstPayment
  const planText = planLines(plans, t).map((line) => `${line.label}: ${line.formula}`).join('; ')
  const kind = submitKind(request)
  const extraCount = choice.recursado.length + shown.pending.length

  return (
    <form id="rm-choice" className="rm-form" onSubmit={(event) => {
      event.preventDefault()
      if (mainGroup !== null && !problem) setConfirming(true)
    }}>
      <div className="rm-grid">
        <div className="rm-main">
          {reviewing && <ReviewLockNotice />}
          {/* While nothing can change the student reads what was saved instead of a form to fill. */}
          {!choosing && saved ? <ReviewSummary request={saved} mainGroups={view.main_groups} title={saved.status === 'por_pagar' ? t('rm.review.choice') : undefined} /> : (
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
          <SummarySheet plans={plans} updating={selection.updating} error={selection.error}
            firstPayment={choosing ? payNow : null} hold={choosing ? hold : null} seatUntil={kept}>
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
        <SubmitBar state={!saved ? t('sbar.new') : observed ? t('sbar.request', { status: requestFlow(saved.status, t).label.toLowerCase() }) : t('sbar.changing')}
          summary={chosenSummary(view.main_groups.find((group) => group.id === mainGroup), extraCount, t)}
          total={payNow ? firstPaymentTotal(payNow, t) : '—'} problem={problem ?? clash} loading={submit.isPending}
          label={t(saved ? 'confirm.save' : 'confirm.choose')} />
      )}
      <StudentConfirmDialog
        summary={confirming ? confirmSubmitSummary({
          kind, semester: eligibility.target_semester,
          groupLabel: mainOption ? `${mainOption.code} · ${shiftLabel(mainOption.shift, t)}` : t('chosen.none'),
          extras: extraLines, total: formatBs(estimate.total), plan: planText || null,
          firstPayment: payNow, seatUntil: kept, observed, underReview: review !== null, reviewText: review, overText: over,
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

/** The cancel control, offered only while the server allows it: a choice not paid yet. */
function CancelRequest({ view, onCancelled }: { view: StudentReenrollment; onCancelled: () => void }) {
  const t = useStudentT()
  const cancel = useCancelReenrollment()
  const [confirming, setConfirming] = useState(false)
  const { request, gates } = view
  if (!request || request.status === 'anulada') return null
  return (
    <>
      {gates.can_cancel && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => { cancel.reset(); setConfirming(true) }}>{t('rm.cancelButton')}</Button>
        </div>
      )}
      {cancel.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(cancel.error, t('rm.cancelError'))}</AlertTitle></Alert>}
      <StudentConfirmDialog
        summary={confirming ? cancelRequestSummary(request, t) : null}
        pending={cancel.isPending}
        cancelLabel={t('rm.back')}
        onConfirm={() => cancel.mutate(undefined, { onSuccess: onCancelled, onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

/** The page reached with «#documento» (from the courses) goes to the document step. */
function useDocumentAnchor() {
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#documento') document.getElementById('documento')?.scrollIntoView({ block: 'start' })
  }, [hash])
}

function ReenrollmentContent({ view, student }: { view: StudentReenrollment; student: StudentProfile | undefined }) {
  const t = useStudentT()
  const { window, request, eligibility, payment, gates } = view
  const saved = request && request.status !== 'anulada' ? request : null
  const waiting = saved?.status === 'por_pagar'
  const done = request?.status === 'realizada'
  const [editing, setEditing] = useState(false)
  // A first choice while the window is open, a waiting one the student opens, or the change Registro asked for.
  const changing = gates.can_edit === true && (
    saved === null || (waiting && editing) || (saved.status === 'observada' && saved.observation_reason === 'cambio_materias')
  )
  const submit = useSubmitReenrollment()
  const selection = useReenrollmentChoice(view, student?.id, changing)
  const blocked = eligibility.blocked ?? []
  const intensive = useStudentIntensiveCourses(blocked.length > 0)
  const [sent, setSent] = useState<SubmitKind | null>(null)
  const send = (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => {
    setSent(null)
    // The choice is kept in the browser only until it is saved: from then on the request holds it.
    submit.mutate(payload, {
      onSuccess: (result) => {
        setSent(result.status === 'pendiente' ? 'enviada' : kind)
        setEditing(false)
        selection.clearStored()
      },
    })
  }
  const toggleEdit = () => {
    submit.reset()
    selection.reset()
    setEditing((value) => !value)
  }
  // The form opens below the card: bring the student to it.
  useEffect(() => {
    if (editing) document.getElementById('rm-choice')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [editing])
  useDocumentAnchor()
  const notice = changing ? selection.review : view.financial_message
  const released = request?.seat_released ?? null
  const submissions = useStudentMigrationSubmissions()
  const enablement = enablementSteps(
    { ...view, windowEnds: window?.is_open ? formatDateInBolivia(window.ends_on) : undefined }, submissions.data?.items, t,
  )
  const panel = {
    window, windowEnds: window ? formatDateInBolivia(window.ends_on) : undefined,
    paymentStatus: payment?.status, paymentReasons: payment?.reasons, released, canChoose: gates.can_edit === true,
  }
  return (
    <>
      {/* One block leads the page: what to pay while the choice waits, otherwise the request status and the next step. */}
      {waiting && (
        <PaymentStatusCard view={view} notice={sent ? sentNotice(sent, t) : null} editing={editing} onToggleEdit={toggleEdit}>
          <CancelRequest view={view} onCancelled={() => setEditing(false)} />
        </PaymentStatusCard>
      )}
      {request && !waiting && (
        <NextActionPanel {...panel} request={request} justSent={sent} onDismissSent={() => setSent(null)}>
          {request.status !== 'anulada' && <StatusFlow request={request} window={window} />}
        </NextActionPanel>
      )}
      {!request && !window?.is_open && <NextActionPanel {...panel} request={null} />}
      {/* While choosing, the message is the one of the choice on screen. */}
      {!waiting && notice && <Alert variant="warning" role="status"><AlertTitle>{notice}</AlertTitle></Alert>}
      {/* A financial review or an expired term: where people get stuck. */}
      {(view.financial_message || (request?.status === 'por_pagar' && termOverText(request.seat, t))) && <HelpLink topic="payments" />}
      {saved && !done && <GroupChangeNotice change={saved.group_change} />}
      {window && !done && <EnablementTracker enablement={enablement} />}
      {/* Without a window, and after completing, the document is still needed for the courses. */}
      {((!window && !done) || (done && documentNeeded(gates.document_status))) && <div id="documento"><MigrationSubmissionCard /></div>}
      {eligibility.target_semester === null
        ? <Alert variant="warning"><AlertTitle>{t('sub.noHistory')}</AlertTitle></Alert>
        : done && request ? (
          <CompletedView request={request} mainGroups={view.main_groups} payment={payment}>
            {view.changes && <ChangesSection changes={view.changes} />}
          </CompletedView>
        )
        : window && (changing || saved) && <Form key={request?.submitted_at ?? 'new'} view={view} student={student} courses={intensive.data?.courses ?? []} selection={selection} choosing={changing} submit={submit} onSend={send} />}
    </>
  )
}
