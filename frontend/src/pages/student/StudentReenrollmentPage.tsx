import { Info } from 'lucide-react'
import { useState } from 'react'

import { useStudentMigrationSubmissions } from '@/api/hooks/useStudentMigrationSubmissions'
import { useCancelReenrollment, useStudentMe, useStudentReenrollment, useSubmitReenrollment, type StudentReenrollment } from '@/api/hooks/useStudentPortal'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { Eyebrow, PrintReceipt, Sheet, ThermalLoader } from '@/components/student'
import { BlockedSubjects } from '@/components/student/reenrollment/BlockedSubjects'
import { ExtraSubjects } from '@/components/student/reenrollment/ExtraSubjects'
import { ReceiptDownload } from '@/components/student/reenrollment/ReceiptDownload'
import { MigrationSubmissionCard } from '@/components/student/migration/MigrationSubmissionCard'
import { EnablementTracker, RequestLockedNotice } from '@/components/student/reenrollment/EnablementTracker'
import { NextActionPanel } from '@/components/student/reenrollment/NextActionPanel'
import { GroupCards } from '@/components/student/reenrollment/GroupCards'
import { RmSection } from '@/components/student/reenrollment/RmSection'
import { CompletedView } from '@/components/student/reenrollment/CompletedView'
import { ConfirmSendDialog } from '@/components/student/reenrollment/ConfirmSendDialog'
import { StatusFlow } from '@/components/student/reenrollment/StatusFlow'
import { SubjectChips } from '@/components/student/reenrollment/SubjectChips'
import { SubmitBar } from '@/components/student/reenrollment/SubmitBar'
import { SummarySheet } from '@/components/student/reenrollment/SummarySheet'
import { canCancelRequest, chosenSummary, confirmSubmitSummary, enablementSteps, firstChoiceClash, gatesLockRequest, recursadoCharge, requestFlow, semesterEstimate, submitKind, type SubmitKind } from '@/components/student/reenrollment/reenrollment-view'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { formatBs } from '@/lib/reenrollmentState'
import { buildSubmission, offeredChoices, shiftLabel, submissionProblem } from '@/lib/studentPortalState'
import { buildReceipt } from '@/lib/studentReceipt'
import { apiErrorMessage } from '@/lib/userCredentials'
import '@/styles/student/reenrollment.css'

interface FormProps {
  view: StudentReenrollment
  /** The mutation lives above the keyed Form: the refetch after a send remounts this component. */
  submit: ReturnType<typeof useSubmitReenrollment>
  onSend: (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => void
}

function Form({ view, submit, onSend }: FormProps) {
  const t = useStudentT()
  const [confirming, setConfirming] = useState(false)
  const me = useStudentMe()
  const [mainGroup, setMainGroup] = useState<number | null>(view.request?.main_group.id ?? null)
  const { eligibility, request } = view
  const locked = !view.window?.is_open || request?.status === 'realizada'
  // Registro adds every recursado and pendiente subject, so the receipt and the amounts count all of them.
  const receipt = buildReceipt({
    eligibility, choices: offeredChoices(eligibility), termCode: view.window?.term_code, studentName: me.data?.full_name, documentNumber: me.data?.document_number,
  }, t)
  const estimate = semesterEstimate(eligibility, t)
  const charge = recursadoCharge(eligibility, t)
  const problem = submissionProblem(view, mainGroup, t)
  // Only the main group's own blocks can clash here: the extra subjects get their group from Registro.
  const clash = locked ? null : firstChoiceClash(view.main_groups.find((group) => group.id === mainGroup), {}, view.groups_by_semester, t)
  const hasExtra = eligibility.recursado.length + eligibility.pending.length > 0
  const blocked = eligibility.blocked ?? []
  const mainOption = view.main_groups.find((group) => group.id === mainGroup)
  const extraLines = [
    ...eligibility.recursado.map((subject) => t('rm.extraLine.recursado', { name: subject.name })),
    ...eligibility.pending.map((subject) => t('rm.extraLine.pendiente', { name: subject.name })),
  ]
  const kind = submitKind(request)
  const extraCount = eligibility.recursado.length + eligibility.pending.length

  return (
    <form className="rm-form" onSubmit={(event) => {
      event.preventDefault()
      if (mainGroup !== null && !problem) setConfirming(true)
    }}>
      <div className="rm-grid">
        <div className="rm-main">
          <RmSection fieldset id="rm-group" title={t('rm.groupTitle', { n: eligibility.target_semester ?? '' })}
            description={t('rm.groupDesc')} disabled={locked}>
            <GroupCards groups={view.main_groups} mainGroup={mainGroup} onChange={setMainGroup} disabled={locked} />
          </RmSection>
          {hasExtra && (
            <RmSection id="rm-extra" title={t('rm.extraTitle')}
              description={t('rm.extraDesc')}>
              <ExtraSubjects recursado={eligibility.recursado} pending={eligibility.pending} items={request?.items ?? []} />
              {eligibility.recursado.length > 0 && (
                <p className="rm-note"><Info aria-hidden="true" />{t('rm.noteRecursado')}</p>
              )}
              {eligibility.pending.length > 0 && <p className="rm-note"><Info aria-hidden="true" />{t('rm.notePending')}</p>}
            </RmSection>
          )}
          {eligibility.regular.length > 0 && (
            <RmSection id="rm-regular" title={t('rm.regularTitle', { n: eligibility.regular.length })}
              description={t('rm.regularDesc')}>
              <SubjectChips subjects={eligibility.regular} />
            </RmSection>
          )}
          {blocked.length > 0 && (
            <RmSection id="rm-blocked" title={t('rm.blockedTitle', { n: blocked.length })}
              description={t('rm.blockedDesc')}>
              <BlockedSubjects subjects={blocked} />
            </RmSection>
          )}
        </div>
        <aside className="rm-side" aria-label={t('sum.aside')}>
          <SummarySheet limitNote={receipt.limitNote} eligibility={eligibility}>
            <PrintReceipt className="mx-auto" title={receipt.title} subtitle={receipt.subtitle} items={receipt.items} total={receipt.total} notes={receipt.notes} />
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
          total={formatBs(estimate.total)} problem={problem ?? clash} loading={submit.isPending}
          label={t(request && request.status !== 'anulada' ? 'confirm.save' : 'confirm.send')} />
      )}
      <ConfirmSendDialog
        summary={confirming ? confirmSubmitSummary({
          kind, semester: eligibility.target_semester,
          groupLabel: mainOption ? `${mainOption.code} · ${shiftLabel(mainOption.shift, t)}` : t('chosen.none'),
          extras: extraLines, total: formatBs(estimate.total),
          recursado: charge ? t('confirm.recursadoValue', { text: charge.text, amount: formatBs(charge.total) }) : null,
        }, t) : null}
        description={t('rm.confirmDesc')}
        cancelLabel={t('rm.back')}
        onConfirm={() => {
          setConfirming(false)
          if (mainGroup !== null) onSend(buildSubmission(mainGroup), kind)
        }}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}

export function StudentReenrollmentPage() {
  const t = useStudentT()
  const view = useStudentReenrollment()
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
      {!view.isError && !view.data && (
        <div role="status" aria-label={t('rm.loading')} className="rm-skeleton">
          <Skeleton className="h-28 w-full rounded-2xl" />
          <div className="rm-skeleton-grid">
            <Skeleton className="h-36 rounded-2xl" />
            <Skeleton className="h-36 rounded-2xl" />
          </div>
          <Skeleton className="h-32 w-full rounded-2xl" />
        </div>
      )}
      {view.data && <ReenrollmentContent view={view.data} />}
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
      <ConfirmAlertDialog
        summary={confirming ? {
          title: t('rm.cancelButton'), confirmLabel: t('rm.cancelButton'), tone: 'destructive',
          rows: [
            { label: t('rm.cancelPeriod'), value: request.term_code },
            { label: t('confirm.group'), value: request.main_group.code },
          ],
          consequence: t('rm.cancelConsequence'),
        } : null}
        pending={cancel.isPending}
        description={t('dlg.review')}
        cancelLabel={t('rm.back')}
        onConfirm={() => cancel.mutate(undefined, { onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

function ReenrollmentContent({ view }: { view: StudentReenrollment }) {
  const t = useStudentT()
  const { window, request, eligibility, payment, gates } = view
  const submit = useSubmitReenrollment()
  const [sent, setSent] = useState<SubmitKind | null>(null)
  const send = (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => {
    setSent(null)
    submit.mutate(payload, { onSuccess: () => setSent(kind) })
  }
  const submissions = useStudentMigrationSubmissions(gates.is_foreign)
  const enablement = enablementSteps(
    { ...view, windowEnds: window?.is_open ? formatDateInBolivia(window.ends_on) : undefined }, submissions.data?.items, t,
  )
  const gateLocked = gatesLockRequest(enablement, { window, request })
  const requestStep = enablement.steps.at(-1)
  const done = request?.status === 'realizada'
  // The recursado to pay en caja: from what the request recorded, or the current estimate before sending.
  const recursado = recursadoCharge(request?.snapshot ?? eligibility, t)
  const panel = {
    window, windowEnds: window ? formatDateInBolivia(window.ends_on) : undefined,
    paymentStatus: payment?.status, paymentReasons: payment?.reasons, recursado,
  }
  return (
    <>
      {/* One status block: the request status, the next action and the status line. An observed request leads the page. */}
      {request && (
        <NextActionPanel {...panel} request={request} justSent={sent} onDismissSent={() => setSent(null)}>
          <StatusFlow request={request} window={window} />
        </NextActionPanel>
      )}
      {window && !done && <EnablementTracker enablement={enablement} payment={payment} />}
      {!window && gates.is_foreign && !done && <MigrationSubmissionCard />}
      {/* While the window is open the tracker's request step says what to do and until when; the panel would repeat it. */}
      {!request && !gateLocked && !window?.is_open && <NextActionPanel {...panel} request={null} />}
      {request && <ReceiptDownload />}
      <CancelRequest view={view} />
      {eligibility.target_semester === null
        ? <Alert variant="warning"><AlertTitle>{t('sub.noHistory')}</AlertTitle></Alert>
        : done && request ? <CompletedView request={request} mainGroups={view.main_groups} />
        : gateLocked && requestStep ? <RequestLockedNotice step={requestStep} />
        : window && <Form key={request?.submitted_at ?? 'new'} view={view} submit={submit} onSend={send} />}
    </>
  )
}
