import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { usePublicationStatus, usePublishBilling, useUnpublishBilling } from '@/api/hooks/useBillingPublication'
import { useBiometricDateRange } from '@/api/hooks/useBiometric'
import { useApprovePlanilla, useGeneratePlanilla, usePlanillaDetail, usePlanillaHistory, usePlanillaStatus, useRejectPlanilla } from '@/api/hooks/usePlanilla'
import type { PlanillaGenerateResponse } from '@/api/types'
import { ApprovalCard } from '@/components/planilla/ApprovalCard'
import { CutoffPeriodSection } from '@/components/planilla/CutoffPeriodSection'
import { DiscountModeSection } from '@/components/planilla/DiscountModeSection'
import { ExclusionPanel } from '@/components/planilla/ExclusionPanel'
import { expandExcludedDays, hydrateExclusionRows } from '@/components/planilla/exclusion-rows'
import { GenerationResultAlert } from '@/components/planilla/GenerationResultAlert'
import { GeneratorFold } from '@/components/planilla/GeneratorFold'
import { GeneratorCard } from '@/components/planilla/GeneratorCard'
import { PlanillaActionBar } from '@/components/planilla/PlanillaActionBar'
import { PlanillaDetailCard } from '@/components/planilla/PlanillaDetailCard'
import { PlanillaHistoryCard } from '@/components/planilla/PlanillaHistoryCard'
import { MONTH_ITEMS, MONTH_NAMES } from '@/components/planilla/planilla-constants'
import { PublicationCard } from '@/components/planilla/PublicationCard'
import { useBillingDelivery } from '@/components/planilla/useBillingDelivery'
import { useExclusionRows } from '@/components/planilla/useExclusionRows'
import { usePaymentOverrides } from '@/components/planilla/usePaymentOverrides'
import { ConfirmActionDialog } from '@/components/shared/ConfirmActionDialog'
import { PageHeader } from '@/components/shared/PageHeader'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTab } from '@/components/ui/tabs'
import { type DiscountMode, type PlanillaConfirmAction, buildConfirmSummary, getGenerationGuard, optionalDate, resolveDiscountMode } from '@/lib/planillaGenerationGuard'
import { getHistoricalPaymentState, getVisiblePlanillaDetail } from '@/lib/planillaHistory'
import { adjustmentsWithoutReason, summarizeAdjustments, type AdjustmentRow } from '@/lib/planillaAdjustments'
import { exclusionProblem } from '@/lib/exclusionProblem'
import { MonthPeriodLabel } from '@/components/shared/MonthPeriodLabel'
import { useMonthPeriod } from '@/hooks/useMonthPeriod'

import { PracticaPlanillaContent } from './PracticaPlanillaContent'

export function PlanillaPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const planillaTab: 'teoricas' | 'practicas' = searchParams.get('tab') === 'practicas' ? 'practicas' : 'teoricas'
  const setPlanillaTab = (next: 'teoricas' | 'practicas') => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('tab', next)
      return params
    }, { replace: true })
  }
  const { month, year, setMonth, setYear } = useMonthPeriod()
  const [lastResult, setLastResult] = useState<PlanillaGenerateResponse | null>(null)
  const [startDate, setStartDate] = useState<string>('')
  const [endDate, setEndDate] = useState<string>('')
  const [datesManuallySet, setDatesManuallySet] = useState(false)
  const [showDetail] = useState(true)
  const [searchTerm, setSearchTerm] = useState('')
  const [detailTab, setDetailTab] = useState<'designations' | 'teachers'>('teachers')
  const [discountMode, setDiscountMode] = useState<DiscountMode | null>(null)
  const [discountModeManuallySet, setDiscountModeManuallySet] = useState(false)
  const [pendingConfirm, setPendingConfirm] = useState<PlanillaConfirmAction | null>(null)
  // null = automatic: folded once the month has a planilla, open while there is something to generate or fix.
  const [generatorOpen, setGeneratorOpen] = useState<boolean | null>(null)

  const overrides = usePaymentOverrides()
  const { paymentOverrides, paymentOverrideReasons } = overrides
  const [exclusionError, setExclusionError] = useState<string | null>(null)
  const exclusions = useExclusionRows()
  const { excludedDays, setExcludedDays, exclusionsEdited, setExclusionsEdited } = exclusions
  const restoringHistoryRef = useRef(false)

  // Salary report download loading state (keyed by planilla id for history rows,
  // "current" for the main action bar). Using a map lets multiple rows spin
  // independently without one blocking the others.
  const [salaryReportLoading, setSalaryReportLoading] = useState<Record<string, boolean>>({})

  const { data: bioRange } = useBiometricDateRange(month, year)
  const { data: planillaStatus, isLoading: planillaStatusLoading } = usePlanillaStatus(month, year)

  // Reset manual flags when month/year changes so auto-fill can run again
  useEffect(() => {
    if (restoringHistoryRef.current) {
      restoringHistoryRef.current = false
      return
    }

    // eslint-disable-next-line react-hooks/set-state-in-effect -- Month/year changes intentionally reset the manual flags so auto-fill can run again.
    setDatesManuallySet(false)
    setDiscountModeManuallySet(false)
    setDiscountMode(null)
    setPendingConfirm(null)
    setGeneratorOpen(null)
    setExclusionsEdited(false)
    setExcludedDays([])
  }, [month, year, setExclusionsEdited, setExcludedDays])

  // Auto-fill dates: prefer stored planilla dates, then biometric, then fallback
  useEffect(() => {
    if (datesManuallySet) return

    // If there's a stored planilla with dates, use those (ensures consistency)
    if (planillaStatus?.start_date && planillaStatus?.end_date) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Form dates are derived from the stored planilla or the biometric coverage.
      setStartDate(planillaStatus.start_date)
      setEndDate(planillaStatus.end_date)
      return
    }

    // Otherwise use biometric suggestion
    if (bioRange?.has_data && bioRange.suggested_start && bioRange.suggested_end) {
      setStartDate(bioRange.suggested_start)
      setEndDate(bioRange.suggested_end)
    } else if (bioRange !== undefined && !bioRange.has_data) {
      // No biometric data: fall back to standard cut-off period
      const prevMonth = month === 1 ? 12 : month - 1
      const prevYear = month === 1 ? year - 1 : year
      setStartDate(`${prevYear}-${String(prevMonth).padStart(2, '0')}-21`)
      setEndDate(`${year}-${String(month).padStart(2, '0')}-20`)
    }
  }, [bioRange, datesManuallySet, month, year, planillaStatus])

  const generatePlanilla = useGeneratePlanilla()
  const { data: history, isLoading: historyLoading } = usePlanillaHistory()
  const { data: publication } = usePublicationStatus(month, year)

  useEffect(() => {
    if (exclusionsEdited) return
    setExcludedDays(hydrateExclusionRows(planillaStatus?.excluded_days_json ?? []))
    setExclusionsEdited(false)
  }, [planillaStatus?.excluded_days_json, exclusionsEdited, month, year, setExcludedDays, setExclusionsEdited])

  // Derive the effective discount mode: the admin's explicit choice for this
  // period, else the stored planilla's mode, else none (Generate stays blocked
  // until a mode is chosen). It never carries over from another period.
  const effectiveDiscountMode: DiscountMode | null = resolveDiscountMode({
    manualMode: discountModeManuallySet ? discountMode : null,
    storedMode: planillaStatus?.discount_mode,
  })

  const expandedExcludedDays = expandExcludedDays(excludedDays)
  // Pass exclusions to detail preview only when the user has actively edited them.
  // undefined = inherit stored exclusions; [] = explicit clear (no exclusions).
  const previewExclusions = exclusionsEdited ? expandedExcludedDays : undefined
  const selectedHistoryState = planillaStatus ? getHistoricalPaymentState(planillaStatus) : null
  const canUseSelectedSnapshot = !planillaStatusLoading && (!selectedHistoryState || selectedHistoryState.snapshotAvailable)
  const detailQuery = usePlanillaDetail(month, year, showDetail && canUseSelectedSnapshot && effectiveDiscountMode !== null, optionalDate(startDate), optionalDate(endDate), effectiveDiscountMode ?? undefined, previewExclusions, { keepPrevious: true })
  // The hook only keeps the previous detail of the same period while a new read loads, so it is shown (with an
  // «Actualizando…» note); generating stays blocked by `previewPending` until the read matches the form.
  const detail = getVisiblePlanillaDetail(detailQuery.data, false, canUseSelectedSnapshot)
  const detailLoading = detailQuery.isLoading
  const detailError = detailQuery.isError
  // Generate must wait until the preview reflects the current form, so the
  // confirmation never shows totals computed for other dates or another mode.
  const previewPending = showDetail && canUseSelectedSnapshot && effectiveDiscountMode !== null
    && (detailQuery.isFetching || detailQuery.isDebouncing)
  const publishBilling = usePublishBilling()
  const unpublishBilling = useUnpublishBilling()
  const approvePlanilla = useApprovePlanilla()
  const rejectPlanilla = useRejectPlanilla()

  const isBillingPublished = publication?.status === 'published'
  const billing = useBillingDelivery({ month, year, isBillingPublished })
  const visibleTeacherTotals = detail?.teacher_totals
    .filter(t => {
      if (!searchTerm) return true
      const term = searchTerm.toLowerCase()
      return t.teacher_name.toLowerCase().includes(term) || t.teacher_ci.includes(term)
    })
    .sort((a, b) => b.total_payment - a.total_payment) ?? []
  const allVisibleTeachersSelected = visibleTeacherTotals.length > 0 && visibleTeacherTotals.every(t => billing.selectedTeachers.has(t.teacher_ci))

  // Each manual adjustment against the amount the planilla calculated for that teacher.
  const adjustmentRows: AdjustmentRow[] = Object.entries(paymentOverrides).map(([id, amount]) => {
    const teacher = detail?.teacher_totals.find((item) => item.teacher_ci === id)
    return {
      id,
      name: teacher?.teacher_name ?? id,
      original: teacher ? (teacher.final_payment ?? teacher.total_payment) : amount,
      amount,
      reason: paymentOverrideReasons[id] ?? '',
    }
  })

  // Pending adjustments, edited exclusions and a running or failed generation keep the generator in view.
  const generatorNeeded = adjustmentRows.length > 0 || exclusionsEdited || Boolean(exclusionError) || generatePlanilla.isPending || generatePlanilla.isError

  const generationGuard = getGenerationGuard({
    startDate,
    endDate,
    mode: effectiveDiscountMode,
    statusLoading: planillaStatusLoading,
    previewPending,
    adjustmentsWithoutReason: adjustmentsWithoutReason(paymentOverrides, paymentOverrideReasons).length,
  })

  const validateExclusions = () => {
    const problem = exclusionProblem(excludedDays)
    setExclusionError(problem)
    return problem === null
  }

  const runGenerate = () => {
    // Guard guarantees both dates and a mode; never send undefined cutoffs.
    if (!generationGuard.canGenerate || !effectiveDiscountMode) return

    setLastResult(null)

    generatePlanilla.mutate(
      {
        month,
        year,
        payment_overrides: paymentOverrides,
        payment_override_reasons: paymentOverrideReasons,
        start_date: startDate,
        end_date: endDate,
        discount_mode: effectiveDiscountMode,
        excluded_days: expandedExcludedDays.length > 0 ? expandedExcludedDays : undefined,
      },
      {
        onSuccess: (data) => setLastResult(data),
      },
    )
  }

  const requestConfirm = (action: PlanillaConfirmAction) => {
    if (action === 'generate' && (!generationGuard.canGenerate || !validateExclusions())) return
    setPendingConfirm(action)
  }

  const confirmSummary = (() => {
    if (!pendingConfirm) return null
    const stored = pendingConfirm === 'generate' ? null : planillaStatus
    const storedState = stored ? getHistoricalPaymentState(stored) : null
    const live = pendingConfirm === 'unpublish' && publication?.status === 'published' ? publication : null
    const summary = buildConfirmSummary({
      action: pendingConfirm,
      kind: 'teoricas',
      month,
      year,
      startDate: stored ? stored.start_date : startDate,
      endDate: stored ? stored.end_date : endDate,
      mode: stored ? (stored.discount_mode ?? null) : effectiveDiscountMode,
      docentes: live ? live.total_teachers : stored ? stored.total_teachers : detail?.total_teachers,
      totalPayment: live ? live.total_payment : stored ? storedState?.amount : detail?.total_payment,
      totalsAreEstimate: pendingConfirm === 'generate',
      hasStoredPlanilla: Boolean(planillaStatus),
      adjustments: pendingConfirm === 'generate' ? summarizeAdjustments(adjustmentRows) : undefined,
    })
    // Generating over an approved planilla replaces it and sends it back to approval: confirm in the destructive tone.
    if (pendingConfirm === 'generate' && planillaStatus?.status === 'approved') {
      return {
        ...summary,
        tone: 'destructive' as const,
        warning: `La planilla de ${MONTH_NAMES[month]} ${year} ya está aprobada. Al generar se va a reemplazar y vuelve a quedar pendiente de aprobación.`,
      }
    }
    return summary
  })()

  const runConfirmedAction = () => {
    const action = pendingConfirm
    setPendingConfirm(null)
    if (action === 'generate') runGenerate()
    else if (action === 'approve' && planillaStatus) approvePlanilla.mutate(planillaStatus.id)
    else if (action === 'reject' && planillaStatus) rejectPlanilla.mutate(planillaStatus.id)
    else if (action === 'publish') publishBilling.mutate({ month, year })
    else if (action === 'unpublish') unpublishBilling.mutate({ month, year })
  }

  const restoreFromHistory = (item: NonNullable<typeof history>[number]) => {
    restoringHistoryRef.current = item.month !== month || item.year !== year
    setMonth(item.month)
    setYear(item.year)
    setStartDate(item.start_date ?? '')
    setEndDate(item.end_date ?? '')
    setDatesManuallySet(true)
    setDiscountMode(item.discount_mode)
    setDiscountModeManuallySet(true)
    setExclusionsEdited(false)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Planilla de Pagos"
        meta={<MonthPeriodLabel month={month} year={year} />}
        description="Genera, aprueba y publica la planilla de haberes docentes."
        actions={(
          <div className="flex items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="planilla-month">Mes</Label>
              <Select
                value={String(month)}
                items={MONTH_ITEMS}
                onValueChange={(value) => setMonth(Number(value))}
              >
                <SelectTrigger id="planilla-month" className="min-w-36"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {MONTH_ITEMS.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="planilla-year">Año</Label>
              <Input
                id="planilla-year"
                type="number"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                min={2020}
                max={2030}
                className="w-24"
                inputClassName="tabular-nums"
              />
            </div>
          </div>
        )}
      />

      {/* Teóricas / Prácticas switch */}
      <Tabs value={planillaTab} onValueChange={(value) => setPlanillaTab(value as 'teoricas' | 'practicas')}>
        <TabsList>
          <TabsTab value="teoricas">Teóricas</TabsTab>
          <TabsTab value="practicas">Prácticas</TabsTab>
        </TabsList>
      </Tabs>

      {/* Prácticas tab content */}
      {planillaTab === 'practicas' && (
        <PracticaPlanillaContent month={month} year={year} setMonth={setMonth} setYear={setYear} />
      )}

      {/* Teóricas tab content */}
      {planillaTab === 'teoricas' && (
      <div className="space-y-6">
      <GeneratorFold
        month={month}
        year={year}
        planillaExists={Boolean(planillaStatus)}
        totalTeachers={planillaStatus?.total_teachers ?? null}
        open={generatorOpen ?? generatorNeeded}
        onOpenChange={setGeneratorOpen}
      >
      <GeneratorCard
        month={month}
        year={year}
        startDate={startDate}
        endDate={endDate}
        effectiveDiscountMode={effectiveDiscountMode}
        generationGuard={generationGuard}
        generatePlanilla={generatePlanilla}
        adjustments={adjustmentRows}
        exclusionError={exclusionError}
        requestConfirm={requestConfirm}
      >
        <CutoffPeriodSection
          bioRange={bioRange}
          startDate={startDate}
          endDate={endDate}
          setStartDate={setStartDate}
          setEndDate={setEndDate}
          setDatesManuallySet={setDatesManuallySet}
        />
        <DiscountModeSection
          effectiveDiscountMode={effectiveDiscountMode}
          onSelectMode={(option) => { setDiscountModeManuallySet(true); setDiscountMode(option) }}
        />
        <ExclusionPanel exclusions={exclusions} />
      </GeneratorCard>
      </GeneratorFold>

      {lastResult && (
        <GenerationResultAlert
          lastResult={lastResult}
          effectiveDiscountMode={effectiveDiscountMode}
          startDate={startDate}
          endDate={endDate}
          salaryReportLoading={salaryReportLoading}
          setSalaryReportLoading={setSalaryReportLoading}
        />
      )}

      <PlanillaHistoryCard
        history={history}
        historyLoading={historyLoading}
        restoreFromHistory={restoreFromHistory}
        salaryReportLoading={salaryReportLoading}
        setSalaryReportLoading={setSalaryReportLoading}
      />

      <ApprovalCard
        selectedHistoryState={selectedHistoryState}
        planillaStatus={planillaStatus}
        published={isBillingPublished}
        canUseSelectedSnapshot={canUseSelectedSnapshot}
        detailError={detailError}
        approvePlanilla={approvePlanilla}
        rejectPlanilla={rejectPlanilla}
        requestConfirm={requestConfirm}
        showActions={false}
      />

      <PublicationCard
        month={month}
        year={year}
        publication={publication}
        planillaStatus={planillaStatus}
        exclusionsEdited={exclusionsEdited}
        canUseSelectedSnapshot={canUseSelectedSnapshot}
        detailError={detailError}
        publishBilling={publishBilling}
        unpublishBilling={unpublishBilling}
        requestConfirm={requestConfirm}
        showActions={false}
      />

      <PlanillaActionBar
        month={month}
        year={year}
        planillaStatus={planillaStatus}
        publication={publication}
        exclusionsEdited={exclusionsEdited}
        canUseSelectedSnapshot={canUseSelectedSnapshot}
        detailError={detailError}
        approvePlanilla={approvePlanilla}
        rejectPlanilla={rejectPlanilla}
        publishBilling={publishBilling}
        unpublishBilling={unpublishBilling}
        requestConfirm={requestConfirm}
      />

      <PlanillaDetailCard
        month={month}
        year={year}
        detail={detail}
        detailLoading={detailLoading}
        detailError={detailError}
        detailQuery={detailQuery}
        effectiveDiscountMode={effectiveDiscountMode}
        detailTab={detailTab}
        setDetailTab={setDetailTab}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        visibleTeacherTotals={visibleTeacherTotals}
        allVisibleTeachersSelected={allVisibleTeachersSelected}
        isBillingPublished={isBillingPublished}
        billing={billing}
        overrides={overrides}
        actionBarVisible={Boolean(planillaStatus)}
      />

      </div>
      )}

      <ConfirmActionDialog
        summary={confirmSummary}
        onConfirm={runConfirmedAction}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  )
}
