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
import { SentNotice } from '@/components/student/reenrollment/SentNotice'
import { StatusFlow, StatusPill } from '@/components/student/reenrollment/StatusFlow'
import { SubjectChips } from '@/components/student/reenrollment/SubjectChips'
import { SubmitBar } from '@/components/student/reenrollment/SubmitBar'
import { SummarySheet } from '@/components/student/reenrollment/SummarySheet'
import { canCancelRequest, chosenSummary, confirmSubmitSummary, enablementSteps, firstChoiceClash, gatesLockRequest, requestFlow, submitKind, type SubmitKind } from '@/components/student/reenrollment/reenrollment-view'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { formatBs } from '@/lib/reenrollmentState'
import { buildSubmission, estimateAmounts, offeredChoices, shiftLabel, submissionProblem } from '@/lib/studentPortalState'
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
  const [confirming, setConfirming] = useState(false)
  const me = useStudentMe()
  const [mainGroup, setMainGroup] = useState<number | null>(view.request?.main_group.id ?? null)
  const { eligibility, request } = view
  const locked = !view.window?.is_open || request?.status === 'realizada'
  // Registro adds every recursado and pendiente subject, so the receipt and the amounts count all of them.
  const receipt = buildReceipt({
    eligibility, choices: offeredChoices(eligibility), termCode: view.window?.term_code, studentName: me.data?.full_name, documentNumber: me.data?.document_number,
  })
  const amounts = estimateAmounts(eligibility)
  const problem = submissionProblem(view, mainGroup)
  // Only the main group's own blocks can clash here: the extra subjects get their group from Registro.
  const clash = locked ? null : firstChoiceClash(view.main_groups.find((group) => group.id === mainGroup), {}, view.groups_by_semester)
  const hasExtra = eligibility.recursado.length + eligibility.pending.length > 0
  const chipsStep = hasExtra ? 3 : 2
  const blocked = eligibility.blocked ?? []
  const blockedStep = chipsStep + (eligibility.regular.length > 0 ? 1 : 0)
  const mainOption = view.main_groups.find((group) => group.id === mainGroup)
  const extraLines = [
    ...eligibility.recursado.map((subject) => `${subject.name} (recursado)`),
    ...eligibility.pending.map((subject) => `${subject.name} (pendiente)`),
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
          <RmSection fieldset step={1} id="rm-group" title={`Semestre ${eligibility.target_semester}: elegí tu grupo`}
            description="Cursás las materias del semestre con este grupo." disabled={locked}>
            <GroupCards groups={view.main_groups} mainGroup={mainGroup} onChange={setMainGroup} disabled={locked} />
          </RmSection>
          {hasExtra && (
            <RmSection step={2} id="rm-extra" title="Materias que vas a cursar además de tu semestre"
              description="No elegís horario para estas materias.">
              <ExtraSubjects recursado={eligibility.recursado} pending={eligibility.pending} items={request?.items ?? []} />
              {eligibility.recursado.length > 0 && (
                <p className="rm-note"><Info aria-hidden="true" />Antes de que Registro complete tu rematrícula tenés que haber pagado el recursado en caja.</p>
              )}
              {eligibility.pending.length > 0 && <p className="rm-note"><Info aria-hidden="true" />No tienen costo de recursado.</p>}
            </RmSection>
          )}
          {eligibility.regular.length > 0 && (
            <RmSection step={chipsStep} id="rm-regular" title={`Materias del semestre (${eligibility.regular.length})`}
              description="Van incluidas con tu grupo. Pasá el cursor o tocá una para ver el detalle.">
              <SubjectChips subjects={eligibility.regular} />
            </RmSection>
          )}
          {blocked.length > 0 && (
            <RmSection step={blockedStep} id="rm-blocked" title={`Materias bloqueadas (${blocked.length})`}
              description="No podés cursarlas todavía: te falta aprobar sus requisitos.">
              <BlockedSubjects subjects={blocked} />
            </RmSection>
          )}
        </div>
        <aside className="rm-side" aria-label="Resumen de montos">
          <SummarySheet title="Resumen de montos (informativo)" limitNote={receipt.limitNote} amounts={amounts} eligibility={eligibility}>
            <PrintReceipt className="mx-auto" title={receipt.title} subtitle={receipt.subtitle} items={receipt.items} total={receipt.total} notes={receipt.notes} />
          </SummarySheet>
        </aside>
      </div>

      {clash && <Alert variant="error" role="alert"><AlertTitle>{clash}</AlertTitle></Alert>}
      {submit.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(submit.error, 'No se pudo enviar tu solicitud.')}</AlertTitle></Alert>}
      {submit.isPending && (
        // R3 as a panel: centered over the page, above the bottom bar, while the request is on its way.
        <div className="rm-sending">
          <Sheet depth={3} padding="md" className="rm-sending-card">
            <ThermalLoader label="Enviando tu solicitud a Registro…" />
            <div className="rm-sending-text" aria-hidden="true">
              <p>Enviando tu solicitud a Registro…</p>
              <p>No cerrés esta pantalla. Tu solicitud queda guardada cuando Registro la confirme.</p>
            </div>
          </Sheet>
        </div>
      )}
      {!locked && (
        <SubmitBar state={request ? `Solicitud ${requestFlow(request.status).label.toLowerCase()}` : 'Solicitud nueva'}
          summary={chosenSummary(view.main_groups.find((group) => group.id === mainGroup), extraCount)}
          total={formatBs(amounts.cuotasTotal + amounts.recursadoTotal)} problem={problem ?? clash} loading={submit.isPending}
          label={request && request.status !== 'anulada' ? 'Guardar cambios' : 'Enviar solicitud'} />
      )}
      <ConfirmAlertDialog
        summary={confirming ? confirmSubmitSummary({
          kind, semester: eligibility.target_semester,
          groupLabel: mainOption ? `${mainOption.code} · ${shiftLabel(mainOption.shift)}` : 'Sin grupo elegido',
          extras: extraLines, total: formatBs(amounts.cuotasTotal + amounts.recursadoTotal),
        }) : null}
        description="Revisá lo que vas a enviar a Registro."
        cancelLabel="Volver"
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
  const view = useStudentReenrollment()
  const window = view.data?.window
  const request = view.data?.request
  const semester = view.data?.eligibility.target_semester

  return (
    <>
      <PageHeader as="h1" className="rm-head"
        breadcrumb={semester != null ? <Eyebrow>Semestre {semester}</Eyebrow> : undefined}
        title={`Rematrícula${window ? ` ${window.term_code}` : ''}`}
        description={window ? `Abierta del ${formatDateInBolivia(window.starts_on)} al ${formatDateInBolivia(window.ends_on)}.` : 'Elegí tu grupo y las materias que vas a cursar el próximo período.'}
        actions={request && <StatusPill request={request} />}
      />
      {view.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudo cargar la rematrícula.</AlertTitle></Alert>}
      {!view.isError && !view.data && (
        <div role="status" aria-label="Cargando rematrícula" className="rm-skeleton">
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
  const cancel = useCancelReenrollment()
  const [confirming, setConfirming] = useState(false)
  const { request, window } = view
  if (!request) return null
  return (
    <>
      {canCancelRequest(request.status, window?.is_open ?? false) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">¿Ya no vas a rematricularte? Anulá tu solicitud y liberás tus cupos.</p>
          <Button type="button" variant="outline" onClick={() => { cancel.reset(); setConfirming(true) }}>Anular solicitud</Button>
        </div>
      )}
      {cancel.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(cancel.error, 'No se pudo anular tu solicitud.')}</AlertTitle></Alert>}
      <ConfirmAlertDialog
        summary={confirming ? {
          title: 'Anular solicitud', confirmLabel: 'Anular solicitud', tone: 'destructive',
          rows: [
            { label: 'Período', value: request.term_code },
            { label: 'Grupo', value: request.main_group.code },
          ],
          consequence: 'Liberás tus cupos. Mientras la rematrícula siga abierta podés enviar la solicitud de nuevo, si hay lugar.',
        } : null}
        pending={cancel.isPending}
        cancelLabel="Volver"
        onConfirm={() => cancel.mutate(undefined, { onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}

function ReenrollmentContent({ view }: { view: StudentReenrollment }) {
  const { window, request, eligibility, payment, gates } = view
  const submit = useSubmitReenrollment()
  const [sent, setSent] = useState<SubmitKind | null>(null)
  const send = (payload: ReturnType<typeof buildSubmission>, kind: SubmitKind) => {
    setSent(null)
    submit.mutate(payload, { onSuccess: () => setSent(kind) })
  }
  const submissions = useStudentMigrationSubmissions(gates.is_foreign)
  const enablement = enablementSteps(view, submissions.data?.items)
  const gateLocked = gatesLockRequest(enablement, { window, request })
  const requestStep = enablement.steps.at(-1)
  return (
    <>
      {window && <EnablementTracker enablement={enablement} payment={payment} />}
      {!window && gates.is_foreign && <MigrationSubmissionCard />}
      {/* While a step is missing the tracker says what to do; the panel would repeat it. */}
      {!gateLocked && (
        <NextActionPanel window={window} windowEnds={window ? formatDateInBolivia(window.ends_on) : undefined} request={request}
          paymentStatus={payment?.status} paymentReasons={payment?.reasons} />
      )}
      {sent && request?.status === 'pendiente' && <SentNotice kind={sent} onDismiss={() => setSent(null)} />}
      {request && <StatusFlow request={request} window={window} />}
      {request && <ReceiptDownload />}
      <CancelRequest view={view} />
      {eligibility.target_semester === null
        ? <Alert variant="warning"><AlertTitle>No encontramos tu historial académico; acercate a Registro.</AlertTitle></Alert>
        : gateLocked && requestStep ? <RequestLockedNotice step={requestStep} />
        : window && <Form key={request?.submitted_at ?? 'new'} view={view} submit={submit} onSend={send} />}
    </>
  )
}
