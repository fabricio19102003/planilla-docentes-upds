import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DragDropProvider, DragOverlay } from '@dnd-kit/react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'
import { CalendarDays, CheckSquare, Clock, LayoutGrid, TriangleAlert, Users, UserX, X } from 'lucide-react'

import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { useAppSettings } from '@/api/hooks/useAppSettings'
import { useScheduleConflicts } from '@/api/hooks/useScheduleConflicts'
import {
  useArchiveScheduleDraft,
  useDeleteScheduleBlock,
  useScheduleAssignments,
  useScheduleBlocks,
  useScheduleDrafts,
  useScheduleWorkload,
} from '@/api/hooks/useSchedulePlanner'
import type { AcademicScheduleBlock, ScheduleActivityType, ScheduleWeekday } from '@/api/types'
import { AssignmentDialog } from '@/components/schedule-planner/AssignmentDialog'
import { AssignmentHistoryDialog } from '@/components/schedule-planner/AssignmentHistoryDialog'
import { BlockFormDialog } from '@/components/schedule-planner/BlockFormDialog'
import { BulkReplaceDialog } from '@/components/schedule-planner/BulkReplaceDialog'
import { ClassroomDialog } from '@/components/schedule-planner/ClassroomDialog'
import { CopyBlocksDialog } from '@/components/schedule-planner/CopyBlocksDialog'
import { DraftDialog } from '@/components/schedule-planner/DraftDialog'
import { MoveBlocksDialog } from '@/components/schedule-planner/MoveBlocksDialog'
import { MovePreviewStatus } from '@/components/schedule-planner/MovePreviewStatus'
import { PlannerHeaderActions } from '@/components/schedule-planner/PlannerHeaderActions'
import { PlannerSidePanel } from '@/components/schedule-planner/PlannerSidePanel'
import { PublicationHistoryDialog } from '@/components/schedule-planner/PublicationHistoryDialog'
import { PublicationReviewDialog } from '@/components/schedule-planner/PublicationReviewDialog'
import { ScheduleGrid } from '@/components/schedule-planner/ScheduleGrid'
import { ScheduleLegend } from '@/components/schedule-planner/ScheduleLegend'
import { SelectBlocksMenu } from '@/components/schedule-planner/SelectBlocksMenu'
import { SelectionActionBar } from '@/components/schedule-planner/SelectionActionBar'
import type { BlockActions, OfferingDragData, PlannerData } from '@/components/schedule-planner/plannerUi'
import { useBlockDrag } from '@/components/schedule-planner/useBlockDrag'
import { useBulkActions } from '@/components/schedule-planner/useBulkActions'
import { CountUp } from '@/components/shared/CountUp'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatCard } from '@/components/shared/StatCard'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { semesterTone } from '@/lib/academicTones'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { formatHours } from '@/lib/displayFormat'
import { causeDescription, causeTitle, groupClashes } from '@/lib/scheduleConflictsState'
import {
  clickSelection,
  plannerErrorMessage,
  pruneSelection,
  selectionSummary,
  teachersWithBlocks,
  toggleSelection,
} from '@/lib/schedulePlannerBulk'
import {
  addMinutes,
  assignmentForReferenceDate,
  blockLayout,
  clashesByBlock,
  conflictsLink,
  defaultBlockMinutes,
  EMPTY_SCHEDULE_BLOCK,
  groupAssignmentsByBlock,
  lastClassroomForGroup,
  parseScheduleCellId,
} from '@/lib/schedulePlannerState'
import type { ScheduleBlockForm } from '@/lib/schedulePlannerState'
import { defaultDraftId, plannerKpis } from '@/lib/schedulePlannerView'
import { cn } from '@/lib/utils'

type BulkDialog =
  | { kind: 'replace'; ids: number[] | null }
  | { kind: 'classroom'; ids: number[] }
  | { kind: 'move'; ids: number[] }
  | { kind: 'copy'; ids: number[]; mode: 'after' | 'days' }

const EMPTY_BLOCKS: AcademicScheduleBlock[] = []

export function SchedulePlannerPage() {
  const programs = useAcademicCollection('programs')
  const offerings = useAcademicCollection('offerings')
  const groups = useAcademicCollection('groups')
  const classrooms = useAcademicCollection('classrooms')
  const drafts = useScheduleDrafts()
  const archiveDraft = useArchiveScheduleDraft()
  const [searchParams] = useSearchParams()
  // ?draft=<id> opens a draft directly (link from "Cargar designación").
  const [selectedDraftId, setSelectedDraftId] = useState<number | null>(() => Number(searchParams.get('draft')) || null)
  // Without a choice the planner opens on the newest editable draft, not on the first (often published, read-only) one.
  const effectiveDraftId = selectedDraftId ?? defaultDraftId(drafts.data ?? [])
  const selectedDraft = drafts.data?.find((draft) => draft.id === effectiveDraftId) ?? null
  const blocks = useScheduleBlocks(effectiveDraftId)
  const blockList = blocks.data ?? EMPTY_BLOCKS
  const assignments = useScheduleAssignments(effectiveDraftId)
  const deleteBlock = useDeleteScheduleBlock(effectiveDraftId)
  const [referenceDate, setReferenceDate] = useState(() => getTodayInBolivia())
  const workload = useScheduleWorkload(effectiveDraftId, referenceDate)
  const academicHourMinutes = useAppSettings().data?.academic_hour_minutes ?? 45
  const conflicts = useScheduleConflicts({
    period: selectedDraft?.academic_period ?? '', source: 'draft', draftId: effectiveDraftId, date: referenceDate, threshold: 40,
  })
  const draftClashes = useMemo(() => conflicts.data?.clashes ?? [], [conflicts.data])
  // The alert counts causes (one room with four groups is one), not the pairs the server reports.
  const draftCauses = useMemo(() => groupClashes(draftClashes), [draftClashes])
  const clashKinds = useMemo(() => clashesByBlock(draftClashes), [draftClashes])
  const layouts = useMemo(() => blockLayout(blockList), [blockList])

  const [draftOpen, setDraftOpen] = useState(false)
  const [editingDraft, setEditingDraft] = useState<typeof selectedDraft>(null)
  const [blockOpen, setBlockOpen] = useState(false)
  const [editingBlock, setEditingBlock] = useState<AcademicScheduleBlock | null>(null)
  const [blockForm, setBlockForm] = useState<ScheduleBlockForm>(EMPTY_SCHEDULE_BLOCK)
  const [assignmentBlock, setAssignmentBlock] = useState<AcademicScheduleBlock | null>(null)
  const [assignmentOpen, setAssignmentOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [publicationOpen, setPublicationOpen] = useState(false)
  const [publicationHistoryOpen, setPublicationHistoryOpen] = useState(false)
  const [publicationEffectiveFrom, setPublicationEffectiveFrom] = useState(() => getTodayInBolivia())
  const [selectedPublicationId, setSelectedPublicationId] = useState<number | null>(null)
  const [bulkDialog, setBulkDialog] = useState<BulkDialog | null>(null)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [dragLabel, setDragLabel] = useState<string | null>(null)

  // Selection and the live preview of a drag or resize.
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [selectionMode, setSelectionMode] = useState(false)
  const gridRef = useRef<HTMLDivElement>(null)

  const editable = selectedDraft?.status === 'draft'
  const scopedOfferings = useMemo(() => offerings.data?.filter((item) =>
    item.active && item.program_id === selectedDraft?.program_id && item.academic_period === selectedDraft?.academic_period
  ) ?? [], [offerings.data, selectedDraft])
  const scopedGroups = useMemo(() => groups.data?.filter((item) =>
    item.active && item.program_id === selectedDraft?.program_id && item.academic_period === selectedDraft?.academic_period
  ) ?? [], [groups.data, selectedDraft])
  const activeClassrooms = useMemo(() => classrooms.data?.filter((item) => item.active) ?? [], [classrooms.data])
  const assignmentsByBlock = useMemo(() => groupAssignmentsByBlock(assignments.data ?? []), [assignments.data])
  const currentAssignments = useMemo(() => Object.fromEntries(blockList.map((block) => [
    block.id,
    assignmentForReferenceDate(assignmentsByBlock[block.id] ?? [], referenceDate),
  ])), [blockList, assignmentsByBlock, referenceDate])

  const kpis = plannerKpis(blockList, currentAssignments)
  const legendSemesters = [...new Set(blockList.map((block) => block.offering.semester))]
    .sort((a, b) => a - b)
    .map((semester) => ({ semester, tone: semesterTone(semester) }))

  const data: PlannerData | null = useMemo(() => (selectedDraft ? {
    draft: selectedDraft,
    editable: selectedDraft.status === 'draft',
    referenceDate,
    blocks: blockList,
    assignmentsByBlock,
    currentAssignments,
    offerings: scopedOfferings,
    groups: scopedGroups,
    classrooms: activeClassrooms,
  } : null), [selectedDraft, referenceDate, blockList, assignmentsByBlock, currentAssignments, scopedOfferings, scopedGroups, activeClassrooms])
  const bulk = useBulkActions(data)

  // Blocks that no longer exist (another draft, or deleted) drop out of the selection by themselves.
  const selection = useMemo(() => pruneSelection(selectedIds, blockList), [selectedIds, blockList])
  const summary = useMemo(
    () => selectionSummary(blockList, selection, assignmentsByBlock, referenceDate),
    [blockList, selection, assignmentsByBlock, referenceDate],
  )
  const teachers = useMemo(() => teachersWithBlocks(blockList, assignmentsByBlock, referenceDate), [blockList, assignmentsByBlock, referenceDate])
  const withoutTeacherIds = blockList.filter((block) => !currentAssignments[block.id]).map((block) => block.id)
  const clashIds = blockList.filter((block) => (clashKinds[block.id] ?? []).length > 0).map((block) => block.id)

  const blockDrag = useBlockDrag({ data, selection, gridRef, bulk, onError: setError, onAnnounce: setAnnouncement })

  const anyDialogOpen = draftOpen || blockOpen || assignmentOpen || historyOpen || publicationOpen || publicationHistoryOpen || bulkOpen
  useEffect(() => {
    if (!selection.length || anyDialogOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLSelectElement)) setSelectedIds([])
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selection.length, anyDialogOpen])

  const openBulk = (dialog: BulkDialog) => { setError(null); setBulkDialog(dialog); setBulkOpen(true) }
  const clearSelection = () => setSelectedIds([])

  const openAssignment = (block: AcademicScheduleBlock) => {
    setAssignmentBlock(block)
    setError(null)
    setAssignmentOpen(true)
  }

  const openHistory = (block: AcademicScheduleBlock) => {
    setAssignmentBlock(block)
    setHistoryOpen(true)
  }

  const openBlockForm = (
    offeringId: number,
    activityType: ScheduleActivityType,
    target?: { weekday: ScheduleWeekday; start_time: string },
  ) => {
    const offering = scopedOfferings.find((item) => item.id === offeringId)
    const firstGroup = scopedGroups.find((item) => item.semester === offering?.semester)
    setEditingBlock(null)
    setBlockForm({
      ...EMPTY_SCHEDULE_BLOCK,
      offering_id: String(offeringId),
      activity_type: activityType,
      group_id: firstGroup ? String(firstGroup.id) : '',
      // The room is not guessed: it is the one the group already uses, or the person has to choose.
      classroom_id: lastClassroomForGroup(blockList, firstGroup?.id ?? null),
      weekday: target?.weekday ?? 'monday',
      start_time: target?.start_time ?? '07:00',
      end_time: addMinutes(target?.start_time ?? '07:00', defaultBlockMinutes(academicHourMinutes)),
    })
    setError(null)
    setBlockOpen(true)
  }

  const editBlock = (block: AcademicScheduleBlock) => {
    setEditingBlock(block)
    setBlockForm({
      offering_id: String(block.offering_id), group_id: String(block.group_id),
      classroom_id: String(block.classroom_id), activity_type: block.activity_type,
      weekday: block.weekday, start_time: block.start_time.slice(0, 5), end_time: block.end_time.slice(0, 5),
      academic_hours: block.academic_hours === null ? '' : String(block.academic_hours),
    })
    setError(null)
    setBlockOpen(true)
  }

  const removeBlock = async (block: AcademicScheduleBlock) => {
    setError(null)
    try { await deleteBlock.mutateAsync(block.id) } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  const handleDragStart = (event: DragStartEvent) => {
    if (blockDrag.onDragStart(event)) return
    const source = event.operation.source?.data as OfferingDragData | undefined
    setDragLabel(source?.label ?? null)
    setAnnouncement(source?.label ? `Moviendo ${source.label}. Usá las flechas para elegir una celda y presioná Enter para soltar.` : '')
  }

  const handleDragEnd = (event: DragEndEvent) => {
    if (blockDrag.onDragEnd(event)) return
    const source = event.operation.source?.data as OfferingDragData | undefined
    const target = event.operation.target ? parseScheduleCellId(String(event.operation.target.id)) : null
    setDragLabel(null)
    if (!event.canceled && source && target) {
      openBlockForm(source.offeringId, source.activityType, target)
      setAnnouncement(`${source.label} seleccionado para ${target.weekday} a las ${target.start_time}. Completá los datos del bloque.`)
    } else {
      setAnnouncement('Movimiento cancelado.')
    }
  }

  const blockActions: BlockActions = {
    onSelect: (blockId, additive) => setSelectedIds((ids) => clickSelection(pruneSelection(ids, blockList), blockId, additive || selectionMode)),
    onToggle: (blockId) => setSelectedIds((ids) => toggleSelection(pruneSelection(ids, blockList), blockId)),
    onEdit: editBlock,
    onDelete: (block) => void removeBlock(block),
    onAssign: openAssignment,
    onHistory: openHistory,
    onMove: (block) => openBulk({ kind: 'move', ids: [block.id] }),
    onResize: blockDrag.onResize,
  }

  const queryError = drafts.isError || offerings.isError || groups.isError || classrooms.isError || blocks.isError || assignments.isError
  const loading = drafts.isLoading || offerings.isLoading || groups.isLoading || classrooms.isLoading
  const assignmentHistory = assignmentBlock ? assignmentsByBlock[assignmentBlock.id] ?? [] : []

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragMove={(event) => { blockDrag.onDragMove(event) }} onDragEnd={handleDragEnd}>
      <div className="flex flex-col gap-6">
        <span className="sr-only" aria-live="assertive">{announcement}</span>
        <PageHeader
          breadcrumb={<span className="flex items-center gap-2 font-medium text-info-foreground"><CalendarDays size={17} aria-hidden="true" />Gestión académica</span>}
          title="Planificador de horarios"
          description="Organizá borradores semanales de lunes a sábado, entre 06:00 y 23:30, con clases de cualquier duración."
          className="mb-0"
          actions={
            <PlannerHeaderActions
              programs={programs.data ?? []}
              editable={Boolean(editable)}
              onDraftCreated={setSelectedDraftId}
              onHistory={() => { setError(null); setPublicationHistoryOpen(true) }}
              onReplaceTeacher={() => openBulk({ kind: 'replace', ids: null })}
              onReview={() => { setError(null); setPublicationOpen(true) }}
              onNewDraft={() => { setEditingDraft(null); setError(null); setDraftOpen(true) }}
            />
          }
        />

        <Alert variant="warning" role="note">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Publicar afecta la planilla</AlertTitle>
          <AlertDescription className="text-xs">
            Publicar un borrador cambia lo que se paga desde su fecha efectiva: sus bloques reemplazan a las designaciones de la misma materia, grupo y semestre en la planilla y la asistencia. Revisá la vista previa antes de publicar; la teoría se bloquea si cambiaría lo que pagan las designaciones.
          </AlertDescription>
        </Alert>

        {selectedDraft && !blocks.isLoading && !queryError && (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard icon={LayoutGrid} tone="primary" title="Bloques" value={<CountUp value={kpis.blocks} />} hint="En el borrador activo" />
            <StatCard
              icon={UserX}
              tone={kpis.unassigned > 0 ? 'warning' : 'success'}
              title="Sin docente"
              value={assignments.isLoading ? '—' : <CountUp value={kpis.unassigned} />}
              hint={kpis.unassigned > 0 ? 'Faltan asignaciones' : 'Todos asignados'}
            />
            <StatCard icon={Clock} tone="info" title="Horas pagadas" value={<CountUp value={kpis.paidHours} format={formatHours} />} hint="Horas académicas por semana" />
            <StatCard
              icon={Users}
              tone="violet"
              title="Docentes"
              value={assignments.isLoading ? '—' : <CountUp value={kpis.teachers} />}
              hint="Con bloques en la fecha de referencia"
            />
          </div>
        )}

        {error && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">
            <p>{error}</p>
            <Button type="button" size="icon-xs" variant="ghost" aria-label="Cerrar aviso" onClick={() => setError(null)}><X aria-hidden="true" /></Button>
          </div>
        )}
        {loading && (
          <div role="status" className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
            <span className="sr-only">Cargando planificador…</span>
            <div aria-hidden="true" className="flex flex-col gap-4"><Skeleton className="h-28 rounded-xl" /><Skeleton className="h-32 rounded-xl" /><Skeleton className="h-48 rounded-xl" /></div>
            <Skeleton aria-hidden="true" className="h-96 rounded-xl" />
          </div>
        )}
        {queryError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo cargar la información del planificador.</p>}

        {!loading && !queryError && (
          <section className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
            <PlannerSidePanel
              drafts={drafts.data ?? []}
              draftId={effectiveDraftId}
              selectedDraft={selectedDraft}
              onSelectDraft={setSelectedDraftId}
              editable={editable}
              onEditDraft={() => { setEditingDraft(selectedDraft); setError(null); setDraftOpen(true) }}
              onArchiveDraft={() => { if (selectedDraft) void archiveDraft.mutateAsync(selectedDraft.id).catch((caught) => setError(plannerErrorMessage(caught))) }}
              referenceDate={referenceDate}
              onReferenceDateChange={setReferenceDate}
              assignmentsLoading={assignments.isLoading}
              offerings={scopedOfferings}
              onAddOffering={openBlockForm}
              workload={{ isLoading: workload.isLoading, isError: workload.isError, data: workload.data }}
            />

            <section aria-labelledby="weekly-grid-title" className="min-w-0">
              <h2 id="weekly-grid-title" className="sr-only">Horario semanal</h2>
              {blocks.isLoading && (
                <div role="status">
                  <span className="sr-only">Cargando bloques…</span>
                  <Skeleton aria-hidden="true" className="h-96 rounded-xl" />
                </div>
              )}
              {selectedDraft && data && !blocks.isLoading ? (
                <div className="flex flex-col gap-3">
                {draftCauses.length > 0 && (
                  <Alert variant="error">
                    <TriangleAlert aria-hidden="true" />
                    <AlertTitle>{draftCauses.length === 1 ? '1 choque en este borrador' : `${draftCauses.length} choques en este borrador`}</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4">
                        {draftCauses.slice(0, 3).map((cause) => <li key={cause.key}>{causeTitle(cause)}: {causeDescription(cause)}</li>)}
                      </ul>
                      <Link className="mt-1 inline-block font-medium underline underline-offset-2" to={conflictsLink(selectedDraft.id, selectedDraft.academic_period)}>
                        Ver choques de este borrador
                      </Link>
                    </AlertDescription>
                  </Alert>
                )}
                <div className={cn('flex flex-wrap items-center justify-between gap-2', selection.length > 0 && 'lg:hidden')}>
                  <ScheduleLegend semesters={legendSemesters} />
                  {editable && (
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" size="sm" aria-pressed={selectionMode} onClick={() => setSelectionMode((value) => !value)}>
                        <CheckSquare aria-hidden="true" />Modo selección
                      </Button>
                      <SelectBlocksMenu
                        teachers={teachers}
                        withoutTeacherIds={withoutTeacherIds}
                        clashIds={clashIds}
                        onSelect={(ids) => { setSelectedIds(ids); if (ids.length) setAnnouncement(`${ids.length} bloques seleccionados.`) }}
                      />
                    </div>
                  )}
                </div>
                {editable && selection.length > 0 && (
                  <SelectionActionBar
                    placement="top"
                    summary={summary}
                    onClear={clearSelection}
                    onReplace={() => openBulk({ kind: 'replace', ids: selection })}
                    onClassroom={() => openBulk({ kind: 'classroom', ids: selection })}
                    onDuplicate={() => openBulk({ kind: 'copy', ids: selection, mode: 'after' })}
                    onCopyToDays={() => openBulk({ kind: 'copy', ids: selection, mode: 'days' })}
                    onMove={() => openBulk({ kind: 'move', ids: selection })}
                  />
                )}
                <MovePreviewStatus previews={blockDrag.preview} blocks={blockList} editable={Boolean(editable)} />
                <ScheduleGrid
                  blocks={blockList}
                  ghosts={blockDrag.ghosts}
                  editable={Boolean(editable)}
                  blockDragActive={blockDrag.draggingIds.length > 0}
                  currentAssignments={currentAssignments}
                  layouts={layouts}
                  clashKinds={clashKinds}
                  selectedIds={selection}
                  showCheckboxes={selectionMode}
                  draggingIds={blockDrag.draggingIds}
                  actions={blockActions}
                  containerRef={gridRef}
                />
                {editable && selection.length > 0 && (
                  <SelectionActionBar
                    placement="bottom"
                    summary={summary}
                    onClear={clearSelection}
                    onReplace={() => openBulk({ kind: 'replace', ids: selection })}
                    onClassroom={() => openBulk({ kind: 'classroom', ids: selection })}
                    onDuplicate={() => openBulk({ kind: 'copy', ids: selection, mode: 'after' })}
                    onCopyToDays={() => openBulk({ kind: 'copy', ids: selection, mode: 'days' })}
                    onMove={() => openBulk({ kind: 'move', ids: selection })}
                  />
                )}
                </div>
              ) : !blocks.isLoading && (
                <div className="rounded-xl border border-dashed bg-card">
                  <EmptyState illustration="empty-calendar" title="Elegí un borrador para ver la semana." description="Elegí uno en el panel lateral o cree un borrador nuevo." />
                </div>
              )}
            </section>
          </section>
        )}

        <DraftDialog
          open={draftOpen}
          onOpenChange={setDraftOpen}
          draft={editingDraft}
          programs={programs.data ?? []}
          onSaved={setSelectedDraftId}
        />
        {data && (
          <>
            <BlockFormDialog open={blockOpen} onOpenChange={setBlockOpen} data={data} editingBlock={editingBlock} initialForm={blockForm} />
            <AssignmentDialog
              open={assignmentOpen}
              onOpenChange={setAssignmentOpen}
              draftId={data.draft.id}
              block={assignmentBlock}
              history={assignmentHistory}
              referenceDate={referenceDate}
            />
            <AssignmentHistoryDialog open={historyOpen} onOpenChange={setHistoryOpen} block={assignmentBlock} history={assignmentHistory} loading={assignments.isLoading} />
            {bulkDialog?.kind === 'replace' && (
              <BulkReplaceDialog open={bulkOpen} onOpenChange={setBulkOpen} data={data} blockIds={bulkDialog.ids} actions={bulk} onDone={clearSelection} />
            )}
            {bulkDialog?.kind === 'classroom' && (
              <ClassroomDialog open={bulkOpen} onOpenChange={setBulkOpen} data={data} blockIds={bulkDialog.ids} actions={bulk} onDone={clearSelection} />
            )}
            {bulkDialog?.kind === 'move' && (
              <MoveBlocksDialog open={bulkOpen} onOpenChange={setBulkOpen} data={data} blockIds={bulkDialog.ids} actions={bulk} onDone={clearSelection} />
            )}
            {bulkDialog?.kind === 'copy' && (
              <CopyBlocksDialog
                open={bulkOpen}
                onOpenChange={setBulkOpen}
                data={data}
                blockIds={bulkDialog.ids}
                mode={bulkDialog.mode}
                actions={bulk}
                onMoveInstead={(ids) => openBulk({ kind: 'move', ids })}
                onDone={clearSelection}
              />
            )}
          </>
        )}
        <PublicationReviewDialog
          open={publicationOpen}
          onOpenChange={setPublicationOpen}
          draftId={effectiveDraftId}
          effectiveFrom={publicationEffectiveFrom}
          onEffectiveFromChange={setPublicationEffectiveFrom}
          onPublished={setSelectedPublicationId}
        />
        <PublicationHistoryDialog
          open={publicationHistoryOpen}
          onOpenChange={setPublicationHistoryOpen}
          selectedPublicationId={selectedPublicationId}
          onSelectPublication={setSelectedPublicationId}
          onCloned={setSelectedDraftId}
        />
      </div>
      <DragOverlay>{dragLabel ? <div className="rounded-lg border border-info/32 bg-card px-4 py-3 text-sm font-semibold shadow-lg">{dragLabel}</div> : null}</DragOverlay>
    </DragDropProvider>
  )
}
