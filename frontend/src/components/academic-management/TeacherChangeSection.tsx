import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, TriangleAlert } from 'lucide-react'

import { useAppSettings } from '@/api/hooks/useAppSettings'
import { useAcademicTeacherSearch } from '@/api/hooks/useAcademicManagement'
import { useScheduleDrafts } from '@/api/hooks/useSchedulePlanner'
import { useApplyTeacherChange, usePreviewTeacherChange, useTeacherChangeHistory, useTeacherDesignations } from '@/api/hooks/useTeacherChange'
import type { DesignationChangeResult } from '@/api/types'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { AppliedResult } from '@/components/academic-management/teacher-change/AppliedResult'
import { ChangeHistory } from '@/components/academic-management/teacher-change/ChangeHistory'
import { DesignationsTable, type ChangeScope } from '@/components/academic-management/teacher-change/DesignationsTable'
import { IncomingLoadMeter } from '@/components/academic-management/teacher-change/IncomingLoadMeter'
import { ReviewSheet } from '@/components/academic-management/teacher-change/ReviewSheet'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { TEACHER_SEARCH_PAGE_SIZE } from '@/lib/academicManagementState'
import {
  NOTE_MAX,
  REASON_OPTIONS,
  activeDesignations,
  apiErrorText,
  changeRequestBody,
  formatDmy,
  joinList,
  outgoingUntil,
  periodOptions,
  plural,
  reasonError,
} from '@/lib/teacherChangeState'

export { ImpactTable } from '@/components/academic-management/teacher-change/ImpactTable'

/** The preview runs by itself once the form is complete; waiting avoids one request per keystroke. */
const PREVIEW_DELAY_MS = 350

function useTeacherPicker() {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const query = useAcademicTeacherSearch(search, page)
  const pageCount = Math.max(1, Math.ceil((query.data?.total ?? 0) / TEACHER_SEARCH_PAGE_SIZE))
  return { search, setSearch, page, setPage, query, pageCount }
}

interface AppliedChange {
  result: DesignationChangeResult
  outgoingName: string
  incomingName: string
  effectiveFrom: string
}

export function TeacherChangeSection() {
  const [chosenPeriod, setChosenPeriod] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState(getTodayInBolivia())
  const [outgoingCi, setOutgoingCi] = useState('')
  const [outgoingName, setOutgoingName] = useState('')
  const [incomingCi, setIncomingCi] = useState('')
  const [incomingName, setIncomingName] = useState('')
  const [scope, setScope] = useState<ChangeScope>('all')
  const [pickId, setPickId] = useState<number | null>(null)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [applied, setApplied] = useState<AppliedChange | null>(null)
  const [view, setView] = useState('new')
  const settings = useAppSettings()
  const drafts = useScheduleDrafts()
  const periods = useMemo(
    () => periodOptions(settings.data?.active_academic_period, (drafts.data ?? []).map((draft) => draft.academic_period)),
    [settings.data?.active_academic_period, drafts.data],
  )
  const period = chosenPeriod || settings.data?.active_academic_period || periods[0] || ''
  const outgoing = useTeacherPicker()
  const incoming = useTeacherPicker()
  const designations = useTeacherDesignations(period, outgoingCi)
  const history = useTeacherChangeHistory(period)
  const { mutate: runPreview, reset: resetPreview, ...preview } = usePreviewTeacherChange()
  const apply = useApplyTeacherChange()

  const active = useMemo(
    () => activeDesignations(designations.data ?? [], effectiveFrom),
    [designations.data, effectiveFrom],
  )
  const reasonProblem = reasonError(reason, note)
  // The chosen row may stop being active when the date changes; "Solo una" without a row has nothing to preview.
  const chosenId = pickId !== null && active.some((item) => item.id === pickId) ? pickId : null
  const body = scope === 'one' && chosenId === null
    ? null
    : changeRequestBody({ period, effectiveFrom, incomingCi, outgoingCi, designationId: scope === 'one' ? chosenId : null, reason, note })
  const bodyKey = body ? JSON.stringify(body) : null
  const previewData = preview.isSuccess && bodyKey !== null && JSON.stringify(preview.variables) === bodyKey ? preview.data : null

  useEffect(() => {
    if (!bodyKey || applied) return
    const timer = setTimeout(() => runPreview(JSON.parse(bodyKey)), PREVIEW_DELAY_MS)
    return () => clearTimeout(timer)
  }, [bodyKey, applied, runPreview])

  const changeScope = (next: ChangeScope) => {
    setScope(next)
    if (next === 'all') setPickId(null)
    else if (chosenId === null && active.length === 1) setPickId(active[0].id)
  }
  const pick = (id: number) => { setScope('one'); setPickId(id) }
  const resetSelection = () => { setScope('all'); setPickId(null) }

  const confirmApply = () => {
    if (!body) return
    apply.mutate(body, {
      onSuccess: (result) => {
        setApplied({ result, outgoingName, incomingName, effectiveFrom })
        setReviewOpen(false)
        resetPreview()
      },
    })
  }

  const newChange = () => {
    setApplied(null)
    setView('new')
    setOutgoingCi('')
    setOutgoingName('')
    setIncomingCi('')
    setIncomingName('')
    setReason('')
    setNote('')
    resetSelection()
    apply.reset()
  }

  const outgoingLabel = outgoingName || 'el docente saliente'
  const incomingLabel = incomingName || 'el docente entrante'
  const selectedCount = scope === 'all' ? active.length : chosenId === null ? 0 : 1
  const hoursPerWeek = active
    .filter((item) => scope === 'all' || item.id === chosenId)
    .reduce((sum, item) => sum + (item.weekly_hours ?? 0), 0)
  const missing = [
    !outgoingCi && 'el docente saliente',
    !incomingCi && 'el docente entrante',
    !effectiveFrom && 'la fecha',
    scope === 'one' && chosenId === null && 'la designación a cambiar',
    reasonProblem && 'el motivo',
  ].filter(Boolean)

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ArrowRightLeft className="size-5" aria-hidden="true" />Cambiar docente</CardTitle>
        <CardDescription>
          Partí de las designaciones activas del docente saliente: ves de entrada cuáles chocan con el horario del entrante.
          Aplicar es una sola operación: se pagan las designaciones y se reasigna el horario publicado desde la fecha del cambio.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={view} onValueChange={(next) => setView(String(next))}>
          <TabsList aria-label="Vista">
            <TabsTab value="new">Nuevo cambio</TabsTab>
            <TabsTab value="history">Historial{history.data ? ` (${history.data.length})` : ''}</TabsTab>
          </TabsList>

          <TabsPanel value="new" className="flex flex-col gap-6 pt-4">
            {applied ? (
              <AppliedResult
                result={applied.result}
                outgoingName={applied.outgoingName}
                incomingName={applied.incomingName}
                effectiveFrom={applied.effectiveFrom}
                onNewChange={newChange}
              />
            ) : (
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <Label htmlFor="teacher-change-outgoing">Docente saliente</Label>
                    <TeacherCombobox
                      id="teacher-change-outgoing"
                      teachers={outgoing.query.data?.items ?? []}
                      value={outgoingCi}
                      onChange={(ci, teacher) => { setOutgoingCi(ci); setOutgoingName(teacher?.full_name ?? ''); resetSelection() }}
                      search={outgoing.search}
                      onSearchChange={(value) => { outgoing.setSearch(value); outgoing.setPage(1) }}
                      loading={outgoing.query.isLoading}
                      page={outgoing.page}
                      pageCount={outgoing.pageCount}
                      onPageChange={outgoing.setPage}
                    />
                  </div>
                  <div>
                    <Label htmlFor="teacher-change-incoming">Docente entrante</Label>
                    <TeacherCombobox
                      id="teacher-change-incoming"
                      teachers={incoming.query.data?.items ?? []}
                      value={incomingCi}
                      onChange={(ci, teacher) => { setIncomingCi(ci); setIncomingName(teacher?.full_name ?? '') }}
                      search={incoming.search}
                      onSearchChange={(value) => { incoming.setSearch(value); incoming.setPage(1) }}
                      loading={incoming.query.isLoading}
                      page={incoming.page}
                      pageCount={incoming.pageCount}
                      onPageChange={incoming.setPage}
                    />
                  </div>
                  <div>
                    <Label htmlFor="teacher-change-period">Período académico</Label>
                    <Select
                      value={period || null}
                      items={periods.map((item) => ({ value: item, label: item }))}
                      disabled={settings.isLoading}
                      onValueChange={(value) => { setChosenPeriod(value ?? ''); resetSelection() }}
                    >
                      <SelectTrigger id="teacher-change-period"><SelectValue /></SelectTrigger>
                      <SelectPopup>
                        {periods.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                      </SelectPopup>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="teacher-change-date">Fecha del cambio</Label>
                    <Input id="teacher-change-date" type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} aria-describedby="teacher-change-date-help" />
                    <p id="teacher-change-date-help" className="mt-1 text-xs text-muted-foreground">
                      {effectiveFrom ? `${outgoingLabel} cobra hasta el ${formatDmy(outgoingUntil(effectiveFrom))}; ${incomingLabel} desde el ${formatDmy(effectiveFrom)}.` : 'Elegí la fecha desde la que enseña el docente entrante.'}
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="teacher-change-reason">Motivo <span className="font-normal text-muted-foreground">(obligatorio)</span></Label>
                    <Select value={reason || null} items={REASON_OPTIONS} onValueChange={(value) => setReason(value ?? '')}>
                      <SelectTrigger
                        id="teacher-change-reason"
                        aria-invalid={reason === '' ? undefined : reasonProblem !== null}
                        aria-describedby="teacher-change-reason-help"
                      >
                        <SelectValue placeholder="Elegí un motivo…" />
                      </SelectTrigger>
                      <SelectPopup>
                        {REASON_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
                      </SelectPopup>
                    </Select>
                    <p id="teacher-change-reason-help" className={`mt-1 text-xs ${reason && reasonProblem ? 'text-destructive-foreground' : 'text-muted-foreground'}`}>
                      {reason && reasonProblem ? reasonProblem : 'Queda en el historial para saber después por qué se hizo el cambio.'}
                    </p>
                  </div>
                  <div>
                    <Label htmlFor="teacher-change-note">Nota <span className="font-normal text-muted-foreground">{reason === 'otro' ? '(obligatoria con «Otro»)' : '(opcional)'}</span></Label>
                    <Textarea
                      id="teacher-change-note"
                      value={note}
                      placeholder="Ej.: presentó su carta de renuncia el 24/11."
                      aria-describedby="teacher-change-note-help"
                      aria-invalid={reason === 'otro' && reasonProblem !== null ? true : undefined}
                      onChange={(event) => setNote(event.target.value)}
                    />
                    <p id="teacher-change-note-help" className="mt-1 text-xs text-muted-foreground">{note.trim().length}/{NOTE_MAX} caracteres.</p>
                  </div>
                </div>

                {!outgoingCi ? (
                  <p className="text-sm text-muted-foreground">Elegí al docente saliente para ver sus designaciones activas.</p>
                ) : designations.isError ? (
                  <p role="alert" className="text-sm text-destructive-foreground">No se pudieron cargar las designaciones del docente.</p>
                ) : designations.isLoading ? (
                  <p className="text-sm text-muted-foreground">Cargando designaciones…</p>
                ) : active.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Este docente no tiene designaciones activas en {period} para esa fecha.</p>
                ) : (
                  <>
                    <DesignationsTable
                      title={`Designaciones activas de ${outgoingLabel} el ${formatDmy(effectiveFrom)}`}
                      designations={active}
                      scope={scope}
                      pickId={chosenId}
                      onScopeChange={changeScope}
                      onPick={pick}
                      preview={previewData}
                      checking={preview.isPending || (body !== null && !preview.isError)}
                      incomingName={incomingName}
                    />
                    {preview.isError && (
                      <Alert variant="error">
                        <TriangleAlert aria-hidden="true" />
                        <AlertTitle>No se pudo verificar el cambio</AlertTitle>
                        <AlertDescription className="text-destructive-foreground">{apiErrorText(preview.error, 'No se pudo calcular la vista previa.')}</AlertDescription>
                      </Alert>
                    )}
                    {previewData?.incoming_load && (
                      <div className="flex flex-col gap-2">
                        <h4 className="text-sm font-medium text-foreground">Carga semanal de {incomingLabel}</h4>
                        <IncomingLoadMeter load={previewData.incoming_load} teacherName={incomingLabel} />
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 border-t pt-4">
                      <Button type="button" disabled={!previewData} onClick={() => { apply.reset(); setReviewOpen(true) }}>Revisar y aplicar…</Button>
                      <p className="text-sm text-muted-foreground">
                        {missing.length > 0
                          ? `Falta completar ${joinList(missing as string[])} para verificar el cambio.`
                          : `${plural(selectedCount, 'designación', 'designaciones')} · ${plural(previewData?.published_blocks.length ?? 0, 'bloque', 'bloques')} · ${hoursPerWeek} h por semana`}
                      </p>
                    </div>
                  </>
                )}
              </>
            )}
          </TabsPanel>

          <TabsPanel value="history" className="pt-4">
            <ChangeHistory period={period} />
          </TabsPanel>
        </Tabs>
      </CardContent>

      {previewData && (
        <ReviewSheet
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          context={{ preview: previewData, outgoingName: outgoingLabel, incomingName: incomingLabel, effectiveFrom, reason, note, reasonProblem }}
          applying={apply.isPending}
          error={apply.error}
          onApply={confirmApply}
        />
      )}
    </Card>
  )
}
