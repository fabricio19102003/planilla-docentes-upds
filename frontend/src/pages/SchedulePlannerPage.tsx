import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { DragDropProvider, DragOverlay, useDraggable, useDroppable } from '@dnd-kit/react'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'
import { Archive, CalendarDays, Clock, GripVertical, History, MoreVertical, Pencil, Plus, Trash2, TriangleAlert, UserRoundPlus, Users, UserX, LayoutGrid } from 'lucide-react'

import { useAcademicCollection } from '@/api/hooks/useAcademicManagement'
import { useScheduleConflicts } from '@/api/hooks/useScheduleConflicts'
import {
  useArchiveScheduleDraft,
  useCloneSchedulePublication,
  useCompatibleScheduleTeachers,
  useDeleteScheduleBlock,
  usePreviewSchedulePublication,
  usePublishScheduleDraft,
  useSaveScheduleBlock,
  useSaveScheduleAssignment,
  useSaveScheduleDraft,
  useScheduleAssignmentHistories,
  useScheduleBlocks,
  useScheduleDrafts,
  useSchedulePublications,
  useScheduleWorkload,
} from '@/api/hooks/useSchedulePlanner'
import { useSimulatePublicationPayroll } from '@/api/hooks/useTeacherChange'
import { ImpactTable } from '@/components/academic-management/TeacherChangeSection'
import { apiErrorText } from '@/lib/teacherChangeState'
import type {
  AcademicScheduleAssignment,
  AcademicScheduleBlock,
  ClashKind,
  ScheduleActivityType,
  ScheduleWeekday,
  SubjectOffering,
} from '@/api/types'
import { useAppSettings } from '@/api/hooks/useAppSettings'
import { DesignationBootstrapDialog } from '@/components/academic-management/DesignationBootstrapDialog'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { ScheduleLegend } from '@/components/schedule-planner/ScheduleLegend'
import { WorkloadBar } from '@/components/schedule-planner/WorkloadBar'
import { CountUp } from '@/components/shared/CountUp'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatCard } from '@/components/shared/StatCard'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_CHIP, TONE_DOT, TONE_TEXT } from '@/components/shared/tones'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@/components/ui/menu'
import { Skeleton } from '@/components/ui/skeleton'
import {
  addMinutes,
  assignmentForReferenceDate,
  assignmentPayload,
  BLOCK_DURATION_PRESETS,
  blockTimeError,
  cellForStart,
  blockDurationMinutes,
  blockLayout,
  clashesByBlock,
  conflictsLink,
  defaultAcademicHours,
  EMPTY_SCHEDULE_BLOCK,
  legacyPaidHours,
  parseScheduleCellId,
  publicationDiffItems,
  replacementWarning,
  scheduleBlockPayload,
  scheduleCellId,
  SCHEDULE_TIMES,
  SCHEDULE_WEEKDAYS,
} from '@/lib/schedulePlannerState'
import { semesterTone } from '@/lib/academicTones'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { clashDescription, clashLabel } from '@/lib/scheduleConflictsState'
import { formatHours } from '@/lib/displayFormat'
import { blockTone, draftStatusTone, plannerKpis, workloadSegments } from '@/lib/schedulePlannerView'
import { cn } from '@/lib/utils'
import type { BlockLayout, ScheduleBlockForm } from '@/lib/schedulePlannerState'

const errorMessage = (error: unknown) => {
  const detail = (error as { response?: { data?: { detail?: string | Array<{ msg: string }> } } })?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map((item) => item.msg).join(' ')
  if (error instanceof Error) return error.message
  return 'No se pudo completar la operación. Revise los datos e intente nuevamente.'
}

// One look for every native <select> in the planner, so the draft picker and the dialog fields match.
const SELECT_CLASS = 'h-10 w-full rounded-md border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32'

// Height of one 30-minute drop cell (h-12); blocks are positioned against it.
const CELL_HEIGHT_PX = 48

type OfferingDragData = { offeringId: number; activityType: ScheduleActivityType; label: string }

function OfferingCard({
  offering,
  activityType,
  disabled,
  onAdd,
}: {
  offering: SubjectOffering
  activityType: ScheduleActivityType
  disabled: boolean
  onAdd: () => void
}) {
  const label = `${offering.subject.code} · ${activityType === 'theory' ? 'Teoría' : 'Práctica'}`
  const { ref, isDragging } = useDraggable<OfferingDragData>({
    id: `offering-${offering.id}-${activityType}`,
    data: { offeringId: offering.id, activityType, label },
    disabled,
  })
  return (
    <article className={`rounded-lg border bg-card p-3 ${isDragging ? 'opacity-40' : ''}`}>
      <div className="flex items-start gap-2">
        <button
          ref={ref}
          type="button"
          disabled={disabled}
          className="mt-0.5 rounded p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={`Arrastrar ${label} al horario`}
        >
          <GripVertical aria-hidden="true" size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{offering.subject.name}</p>
          <p className="text-xs text-muted-foreground">{label} · Semestre {offering.semester}</p>
        </div>
      </div>
      <Button type="button" variant="outline" size="sm" className="mt-3 w-full" disabled={disabled} onClick={onAdd}>
        Agregar al horario
      </Button>
    </article>
  )
}

function ScheduleCell({
  weekday,
  time,
  blocks,
  disabled,
  currentAssignments,
  layouts,
  clashKinds,
  onEdit,
  onDelete,
  onAssign,
  onHistory,
}: {
  weekday: ScheduleWeekday
  time: string
  blocks: AcademicScheduleBlock[]
  disabled: boolean
  currentAssignments: Record<number, AcademicScheduleAssignment | null>
  layouts: Record<number, BlockLayout>
  clashKinds: Record<number, ClashKind[]>
  onEdit: (block: AcademicScheduleBlock) => void
  onDelete: (block: AcademicScheduleBlock) => void
  onAssign: (block: AcademicScheduleBlock) => void
  onHistory: (block: AcademicScheduleBlock) => void
}) {
  const { ref, isDropTarget } = useDroppable({ id: scheduleCellId(weekday, time), disabled })
  return (
    <td
      ref={ref}
      className={`relative h-12 min-w-40 border-l border-t p-1 align-top transition-colors ${isDropTarget ? 'bg-info/8 ring-2 ring-inset ring-info/32' : 'bg-card'}`}
      aria-label={`${SCHEDULE_WEEKDAYS.find((day) => day.value === weekday)?.label}, ${time}`}
    >
      {blocks.map((block) => {
        const { tone, dashed } = blockTone(block)
        const teacherName = currentAssignments[block.id]?.teacher_name
        const kinds = clashKinds[block.id] ?? []
        const { offsetMinutes, durationMinutes, lane, lanes } = layouts[block.id] ?? { offsetMinutes: 0, durationMinutes: 30, lane: 0, lanes: 1 }
        return (
          <div
            key={block.id}
            style={{
              top: `${(offsetMinutes / 30) * CELL_HEIGHT_PX}px`,
              height: `${Math.max((durationMinutes / 30) * CELL_HEIGHT_PX - 2, 20)}px`,
              left: `calc(${(lane / lanes) * 100}% + 2px)`,
              width: `calc(${100 / lanes}% - 4px)`,
            }}
            className={cn(
              'absolute z-[1] overflow-hidden rounded-md border py-1.5 pl-3 pr-1 text-xs text-foreground',
              TONE_CHIP[tone],
              'text-foreground',
              dashed ? 'border-dashed border-foreground/40' : 'border-solid border-foreground/15',
              kinds.length > 0 && 'ring-2 ring-destructive',
            )}
          >
            <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-1', TONE_DOT[tone])} />
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0">
                <p className={cn('truncate font-semibold', TONE_TEXT[tone])}>{block.offering.subject.code} · {block.group.code}</p>
                <p className="tabular-nums">{block.start_time.slice(0, 5)}–{block.end_time.slice(0, 5)} · {block.paid_hours} h</p>
              </div>
              <Menu>
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-card/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32"
                      aria-label={`Acciones del bloque ${block.offering.subject.code}`}
                    />
                  }
                >
                  <MoreVertical aria-hidden="true" size={14} />
                </MenuTrigger>
                <MenuPopup align="end" className="min-w-48">
                  <MenuItem disabled={disabled} onClick={() => onAssign(block)}>
                    <UserRoundPlus aria-hidden="true" />
                    {teacherName ? 'Reemplazar docente' : 'Asignar docente'}
                  </MenuItem>
                  <MenuItem onClick={() => onHistory(block)}>
                    <History aria-hidden="true" />
                    Historial de asignaciones
                  </MenuItem>
                  <MenuItem disabled={disabled} onClick={() => onEdit(block)}>
                    <Pencil aria-hidden="true" />
                    Editar bloque
                  </MenuItem>
                  <MenuItem variant="destructive" disabled={disabled} onClick={() => onDelete(block)}>
                    <Trash2 aria-hidden="true" />
                    Eliminar bloque
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="text-muted-foreground">{block.classroom.code}</span>
              {teacherName
                ? <span className="min-w-0 truncate font-medium">{teacherName}</span>
                : <StatusBadge tone="warning">Sin docente</StatusBadge>}
              {kinds.length > 0 && <StatusBadge tone="destructive">Choque: {kinds.map(clashLabel).join(', ')}</StatusBadge>}
            </div>
          </div>
        )
      })}
    </td>
  )
}

export function SchedulePlannerPage() {
  const programs = useAcademicCollection('programs')
  const offerings = useAcademicCollection('offerings')
  const groups = useAcademicCollection('groups')
  const classrooms = useAcademicCollection('classrooms')
  const drafts = useScheduleDrafts()
  const saveDraft = useSaveScheduleDraft()
  const archiveDraft = useArchiveScheduleDraft()
  const [searchParams] = useSearchParams()
  // ?draft=<id> opens a draft directly (link from "Cargar designación").
  const [selectedDraftId, setSelectedDraftId] = useState<number | null>(() => Number(searchParams.get('draft')) || null)
  const effectiveDraftId = selectedDraftId ?? drafts.data?.[0]?.id ?? null
  const selectedDraft = drafts.data?.find((draft) => draft.id === effectiveDraftId) ?? null
  const blocks = useScheduleBlocks(effectiveDraftId)
  const blockIds = blocks.data?.map((block) => block.id) ?? []
  const assignmentHistories = useScheduleAssignmentHistories(effectiveDraftId, blockIds)
  const saveBlock = useSaveScheduleBlock(effectiveDraftId)
  const deleteBlock = useDeleteScheduleBlock(effectiveDraftId)
  const [referenceDate, setReferenceDate] = useState(() => getTodayInBolivia())
  const workload = useScheduleWorkload(effectiveDraftId, referenceDate)
  const conflicts = useScheduleConflicts({
    period: selectedDraft?.academic_period ?? '', source: 'draft', draftId: effectiveDraftId, date: referenceDate, threshold: 40,
  })
  const draftClashes = useMemo(() => conflicts.data?.clashes ?? [], [conflicts.data])
  const clashKinds = useMemo(() => clashesByBlock(draftClashes), [draftClashes])
  const layouts = useMemo(() => blockLayout(blocks.data ?? []), [blocks.data])
  const publications = useSchedulePublications()
  const previewPublication = usePreviewSchedulePublication(effectiveDraftId)
  const simulatePayroll = useSimulatePublicationPayroll(effectiveDraftId)
  const publishDraft = usePublishScheduleDraft(effectiveDraftId)
  const clonePublication = useCloneSchedulePublication()
  const [draftOpen, setDraftOpen] = useState(false)
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null)
  const [draftForm, setDraftForm] = useState({ program_id: '', academic_period: '', name: '' })
  const [blockOpen, setBlockOpen] = useState(false)
  const [editingBlock, setEditingBlock] = useState<AcademicScheduleBlock | null>(null)
  const [blockForm, setBlockForm] = useState<ScheduleBlockForm>(EMPTY_SCHEDULE_BLOCK)
  const appSettings = useAppSettings()
  const academicHourMinutes = appSettings.data?.academic_hour_minutes ?? 45
  const blockFormError = blockTimeError(blockForm.start_time, blockForm.end_time)
  const keepsLegacyHours = Boolean(editingBlock && editingBlock.academic_hours === null)
  const prefilledHours = blockFormError
    ? null
    : keepsLegacyHours
      ? legacyPaidHours(blockForm.start_time, blockForm.end_time)
      : defaultAcademicHours(blockForm.start_time, blockForm.end_time, academicHourMinutes)
  const [assignmentBlock, setAssignmentBlock] = useState<AcademicScheduleBlock | null>(null)
  const [assignmentOpen, setAssignmentOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [publicationOpen, setPublicationOpen] = useState(false)
  const [publicationHistoryOpen, setPublicationHistoryOpen] = useState(false)
  const [publicationEffectiveFrom, setPublicationEffectiveFrom] = useState(
    () => getTodayInBolivia(),
  )
  const [selectedPublicationId, setSelectedPublicationId] = useState<number | null>(null)
  const [cloneName, setCloneName] = useState('')
  const publishConfirmRef = useRef<HTMLButtonElement>(null)
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherPage, setTeacherPage] = useState(1)
  const [assignmentForm, setAssignmentForm] = useState({
    teacher_ci: '', effective_from: referenceDate, effective_to: '',
  })
  const compatibleTeachers = useCompatibleScheduleTeachers(
    effectiveDraftId,
    assignmentOpen ? assignmentBlock?.id ?? null : null,
    assignmentForm.effective_from,
    assignmentForm.effective_to,
    teacherSearch,
    teacherPage,
  )
  const saveAssignment = useSaveScheduleAssignment(effectiveDraftId, assignmentBlock?.id ?? null)
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [dragLabel, setDragLabel] = useState<string | null>(null)

  const editable = selectedDraft?.status === 'draft'
  const scopedOfferings = useMemo(() => offerings.data?.filter((item) =>
    item.active && item.program_id === selectedDraft?.program_id && item.academic_period === selectedDraft?.academic_period
  ) ?? [], [offerings.data, selectedDraft])
  const scopedGroups = groups.data?.filter((item) =>
    item.active && item.program_id === selectedDraft?.program_id && item.academic_period === selectedDraft?.academic_period
  ) ?? []
  const activeClassrooms = classrooms.data?.filter((item) => item.active) ?? []
  const currentAssignments = Object.fromEntries(blockIds.map((blockId) => [
    blockId,
    assignmentForReferenceDate(assignmentHistories.data[blockId] ?? [], referenceDate),
  ])) as Record<number, AcademicScheduleAssignment | null>

  const kpis = plannerKpis(blocks.data ?? [], currentAssignments)
  const legendSemesters = [...new Set((blocks.data ?? []).map((block) => block.offering.semester))]
    .sort((a, b) => a - b)
    .map((semester) => ({ semester, tone: semesterTone(semester) }))

  const openAssignment = (block: AcademicScheduleBlock) => {
    setAssignmentBlock(block)
    setAssignmentForm({ teacher_ci: '', effective_from: referenceDate, effective_to: '' })
    setTeacherSearch('')
    setTeacherPage(1)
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
      classroom_id: activeClassrooms[0] ? String(activeClassrooms[0].id) : '',
      weekday: target?.weekday ?? 'monday',
      start_time: target?.start_time ?? '07:00',
      end_time: addMinutes(target?.start_time ?? '07:00', 60),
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

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.operation.source?.data as OfferingDragData | undefined
    setDragLabel(data?.label ?? null)
    setAnnouncement(data ? `Moviendo ${data.label}. Use las flechas para elegir una celda y presione Enter para soltar.` : '')
  }

  const handleDragEnd = (event: DragEndEvent) => {
    const data = event.operation.source?.data as OfferingDragData | undefined
    const target = event.operation.target ? parseScheduleCellId(String(event.operation.target.id)) : null
    setDragLabel(null)
    if (!event.canceled && data && target) {
      openBlockForm(data.offeringId, data.activityType, target)
      setAnnouncement(`${data.label} seleccionado para ${target.weekday} a las ${target.start_time}. Complete los datos del bloque.`)
    } else {
      setAnnouncement('Movimiento cancelado.')
    }
  }

  const submitDraft = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      const created = await saveDraft.mutateAsync({ id: editingDraftId ?? undefined, payload: {
        program_id: Number(draftForm.program_id), academic_period: draftForm.academic_period, name: draftForm.name,
      } })
      setSelectedDraftId(created.id)
      setDraftOpen(false)
    } catch (caught) { setError(errorMessage(caught)) }
  }

  const submitBlock = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (blockFormError) {
      setError(blockFormError)
      return
    }
    try {
      await saveBlock.mutateAsync({ id: editingBlock?.id, payload: scheduleBlockPayload(blockForm) })
      setBlockOpen(false)
    } catch (caught) { setError(errorMessage(caught)) }
  }

  const submitAssignment = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!assignmentBlock) return
    const replacesExisting = Boolean(assignmentForReferenceDate(
      assignmentHistories.data[assignmentBlock.id] ?? [], assignmentForm.effective_from,
    ))
    try {
      await saveAssignment.mutateAsync({
        replace: replacesExisting,
        payload: assignmentPayload(
          assignmentForm.teacher_ci,
          assignmentForm.effective_from,
          assignmentForm.effective_to,
        ),
      })
      setAssignmentOpen(false)
    } catch (caught) { setError(errorMessage(caught)) }
  }

  const removeBlock = async (block: AcademicScheduleBlock) => {
    setError(null)
    try { await deleteBlock.mutateAsync(block.id) } catch (caught) { setError(errorMessage(caught)) }
  }

  const queryError = drafts.isError || offerings.isError || groups.isError || classrooms.isError || blocks.isError || assignmentHistories.isError
  const loading = drafts.isLoading || offerings.isLoading || groups.isLoading || classrooms.isLoading
  const selectedHistory = assignmentBlock ? assignmentHistories.data[assignmentBlock.id] ?? [] : []
  const assignmentAtEffectiveDate = assignmentForReferenceDate(
    selectedHistory, assignmentForm.effective_from,
  )
  const compatiblePageCount = Math.max(1, Math.ceil((compatibleTeachers.data?.total ?? 0) / 20))
  const selectedPublication = publications.data?.find(
    (publication) => publication.id === selectedPublicationId,
  ) ?? publications.data?.[0] ?? null

  useEffect(() => {
    if (previewPublication.data?.can_publish) publishConfirmRef.current?.focus()
  }, [previewPublication.data])

  const openPublicationReview = () => {
    previewPublication.reset()
    setError(null)
    setPublicationOpen(true)
  }

  const publishReviewedDraft = async () => {
    if (!previewPublication.data) return
    setError(null)
    try {
      const publication = await publishDraft.mutateAsync({
        effectiveFrom: publicationEffectiveFrom,
        digest: previewPublication.data.digest,
      })
      setSelectedPublicationId(publication.id)
      setPublicationOpen(false)
    } catch (caught) { setError(errorMessage(caught)) }
  }

  const cloneSelectedPublication = async () => {
    if (!selectedPublication) return
    setError(null)
    try {
      const draft = await clonePublication.mutateAsync({
        publicationId: selectedPublication.id, name: cloneName,
      })
      setSelectedDraftId(draft.id)
      setCloneName('')
      setPublicationHistoryOpen(false)
    } catch (caught) { setError(errorMessage(caught)) }
  }

  return (
    <DragDropProvider onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="flex flex-col gap-6">
        <span className="sr-only" aria-live="assertive">{announcement}</span>
        <PageHeader
          breadcrumb={<span className="flex items-center gap-2 font-medium text-info-foreground"><CalendarDays size={17} aria-hidden="true" />Gestión académica</span>}
          title="Planificador de horarios"
          description="Organice borradores semanales de lunes a sábado, entre 06:00 y 23:30, con clases de cualquier duración."
          className="mb-0"
          actions={
            <>
              <DesignationBootstrapDialog
                programs={programs.data ?? []}
                onContinue={(draftId) => setSelectedDraftId(draftId)}
              />
              <Button variant="outline" onClick={() => { setError(null); setPublicationHistoryOpen(true) }}>
                Historial de publicaciones
              </Button>
              {editable && <Button variant="outline" onClick={openPublicationReview}>Revisar publicación</Button>}
              <Button onClick={() => { setEditingDraftId(null); setDraftForm({ program_id: '', academic_period: '', name: '' }); setError(null); setDraftOpen(true) }}>
                <Plus aria-hidden="true" />Nuevo borrador
              </Button>
            </>
          }
        />

        <Alert variant="warning" role="note">
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Publicar afecta la planilla</AlertTitle>
          <AlertDescription className="text-xs">
            Publicar un borrador cambia lo que se paga desde su fecha efectiva: sus bloques reemplazan a las designaciones de la misma materia, grupo y semestre en la planilla y la asistencia. Revise la vista previa antes de publicar; la teoría se bloquea si cambiaría lo que pagan las designaciones.
          </AlertDescription>
        </Alert>

        {selectedDraft && !blocks.isLoading && !queryError && (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard icon={LayoutGrid} tone="primary" title="Bloques" value={<CountUp value={kpis.blocks} />} hint="En el borrador activo" />
            <StatCard
              icon={UserX}
              tone={kpis.unassigned > 0 ? 'warning' : 'success'}
              title="Sin docente"
              value={assignmentHistories.isLoading ? '—' : <CountUp value={kpis.unassigned} />}
              hint={kpis.unassigned > 0 ? 'Faltan asignaciones' : 'Todos asignados'}
            />
            <StatCard icon={Clock} tone="info" title="Horas pagadas" value={<CountUp value={kpis.paidHours} format={formatHours} />} hint="Horas académicas por semana" />
            <StatCard
              icon={Users}
              tone="violet"
              title="Docentes"
              value={assignmentHistories.isLoading ? '—' : <CountUp value={kpis.teachers} />}
              hint="Con bloques en la fecha de referencia"
            />
          </div>
        )}

        {error && !blockOpen && !draftOpen && !assignmentOpen && !publicationOpen && !publicationHistoryOpen && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
        {loading && (
          <div role="status" className="grid gap-5 xl:grid-cols-[280px_minmax(0,1fr)]">
            <span className="sr-only">Cargando planificador…</span>
            <div aria-hidden="true" className="flex flex-col gap-4"><Skeleton className="h-28 rounded-xl" /><Skeleton className="h-32 rounded-xl" /><Skeleton className="h-48 rounded-xl" /></div>
            <Skeleton aria-hidden="true" className="h-96 rounded-xl" />
          </div>
        )}
        {queryError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo cargar la información del planificador.</p>}

        {!loading && !queryError && (
          <section className="grid gap-5 xl:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="flex flex-col gap-4">
              <div className="rounded-xl border bg-card p-4">
                <Label htmlFor="schedule-draft">Borrador activo</Label>
                <select id="schedule-draft" value={effectiveDraftId ?? ''} onChange={(event) => setSelectedDraftId(event.target.value ? Number(event.target.value) : null)} className={`mt-2 ${SELECT_CLASS}`}>
                  <option value="">Seleccione un borrador</option>
                  {drafts.data?.map((draft) => <option key={draft.id} value={draft.id}>{draft.name} · {draft.academic_period}</option>)}
                </select>
                {selectedDraft && (
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <StatusBadge tone={draftStatusTone(selectedDraft.status)}>
                      {selectedDraft.status === 'draft' ? 'Borrador' : selectedDraft.status === 'published' ? 'Publicado e inmutable' : 'Archivado'}
                    </StatusBadge>
                    {editable && <div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => { setEditingDraftId(selectedDraft.id); setDraftForm({ program_id: String(selectedDraft.program_id), academic_period: selectedDraft.academic_period, name: selectedDraft.name }); setError(null); setDraftOpen(true) }}><Pencil aria-hidden="true" />Editar</Button><Button size="sm" variant="outline" onClick={() => void archiveDraft.mutateAsync(selectedDraft.id).catch((caught) => setError(errorMessage(caught)))}><Archive aria-hidden="true" />Archivar</Button></div>}
                  </div>
                )}
              </div>
              <div className="rounded-xl border bg-card p-4">
                <Label htmlFor="schedule-reference-date">Fecha de referencia</Label>
                <Input
                  id="schedule-reference-date"
                  type="date"
                  value={referenceDate}
                  onChange={(event) => setReferenceDate(event.target.value)}
                  className="mt-2"
                />
                <p className="mt-2 text-xs text-muted-foreground">Define qué docente y carga semanal se muestran.</p>
                {assignmentHistories.isLoading && <p role="status" className="mt-2 text-xs text-muted-foreground">Cargando asignaciones…</p>}
              </div>
              <div className="rounded-xl border bg-muted/40 p-4">
                <h2 className="font-semibold text-foreground">Actividades disponibles</h2>
                <p className="mb-3 mt-1 text-xs text-muted-foreground">Arrastre una actividad o use “Agregar al horario”.</p>
                <div className="flex flex-col gap-2">
                  {scopedOfferings.flatMap((offering) => (['theory', 'practice'] as const)
                    .filter((type) => (type === 'theory' ? offering.theory_hours : offering.practice_hours) > 0)
                    .map((type) => <OfferingCard key={`${offering.id}-${type}`} offering={offering} activityType={type} disabled={!editable} onAdd={() => openBlockForm(offering.id, type)} />))}
                  {selectedDraft && !scopedOfferings.length && <EmptyState illustration="empty-box" className="py-4 md:py-4" title="Sin ofertas" description="No hay ofertas activas para este programa y período." />}
                  {!selectedDraft && <EmptyState illustration="empty-calendar" className="py-4 md:py-4" title="Sin borrador" description="Seleccione o cree un borrador para comenzar." />}
                </div>
              </div>
              <div className="rounded-xl border bg-card p-4" aria-labelledby="workload-title">
                <h2 id="workload-title" className="font-semibold text-foreground">Carga docente semanal</h2>
                {workload.isLoading && (
                  <div role="status" className="mt-3 flex flex-col gap-2">
                    <span className="sr-only">Cargando carga docente…</span>
                    <Skeleton aria-hidden="true" className="h-14 rounded-md" /><Skeleton aria-hidden="true" className="h-14 rounded-md" />
                  </div>
                )}
                {workload.isError && <p role="alert" className="mt-2 text-sm text-destructive-foreground">No se pudo cargar la vista previa.</p>}
                {!workload.isLoading && !workload.isError && !workload.data?.items.length && <EmptyState illustration="empty-inbox" className="py-4 md:py-4" title="Sin carga" description="No hay asignaciones vigentes en esta fecha." />}
                <ul className="mt-3 flex flex-col gap-2">
                  {workload.data?.items.map((item) => {
                    const { overloaded } = workloadSegments(item)
                    return (
                      <li key={item.teacher_ci} className="rounded-md bg-muted/40 p-2 text-xs">
                        <div className="flex items-center gap-2">
                          <PersonAvatar name={item.teacher_name} colorKey={item.teacher_ci} size="sm" />
                          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">{item.teacher_name}</p>
                          <span className={cn('shrink-0 font-semibold tabular-nums', overloaded ? TONE_TEXT.destructive : 'text-foreground')}>{formatHours(item.total_minutes_week / 60)}</span>
                        </div>
                        <div className="mt-2"><WorkloadBar item={item} /></div>
                        <p className="mt-1 text-muted-foreground">
                          Teoría {formatHours(item.theory_minutes_week / 60)} · Práctica {formatHours(item.practice_minutes_week / 60)}
                          {overloaded && <span className={cn('font-medium', TONE_TEXT.destructive)}> · Supera la referencia semanal</span>}
                        </p>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </aside>

            <section aria-labelledby="weekly-grid-title" className="min-w-0">
              <h2 id="weekly-grid-title" className="sr-only">Horario semanal</h2>
              {blocks.isLoading && (
                <div role="status">
                  <span className="sr-only">Cargando bloques…</span>
                  <Skeleton aria-hidden="true" className="h-96 rounded-xl" />
                </div>
              )}
              {selectedDraft && !blocks.isLoading ? (
                <div className="flex flex-col gap-3">
                {selectedDraft && draftClashes.length > 0 && (
                  <Alert variant="error">
                    <TriangleAlert aria-hidden="true" />
                    <AlertTitle>{draftClashes.length === 1 ? '1 choque en este borrador' : `${draftClashes.length} choques en este borrador`}</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4">
                        {draftClashes.slice(0, 3).map((clash) => <li key={`${clash.kind}-${clash.keys.join('-')}`}>{clashDescription(clash)}</li>)}
                      </ul>
                      <Link className="mt-1 inline-block font-medium underline underline-offset-2" to={conflictsLink(selectedDraft.id, selectedDraft.academic_period)}>
                        Ver choques de este borrador
                      </Link>
                    </AlertDescription>
                  </Alert>
                )}
                <ScheduleLegend semesters={legendSemesters} />
                <div className="max-h-[70vh] overflow-auto rounded-xl border bg-card">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-muted text-foreground">
                      <tr><th scope="col" className="min-w-20 p-3">Hora</th>{SCHEDULE_WEEKDAYS.map((day) => <th key={day.value} scope="col" className="min-w-40 border-l p-3">{day.label}</th>)}</tr>
                    </thead>
                    <tbody>
                      {SCHEDULE_TIMES.map((time) => <tr key={time}>
                        <th scope="row" className="border-t bg-muted/40 px-2 py-1 align-top text-xs tabular-nums font-medium text-muted-foreground">{time}</th>
                        {SCHEDULE_WEEKDAYS.map((day) => <ScheduleCell key={day.value} weekday={day.value} time={time} disabled={!editable} blocks={blocks.data?.filter((block) => block.weekday === day.value && cellForStart(block.start_time.slice(0, 5)) === time) ?? []} currentAssignments={currentAssignments} layouts={layouts} clashKinds={clashKinds} onAssign={openAssignment} onHistory={openHistory} onEdit={editBlock} onDelete={(block) => void removeBlock(block)} />)}
                      </tr>)}
                    </tbody>
                  </table>
                </div>
                </div>
              ) : !blocks.isLoading && (
                <div className="rounded-xl border border-dashed bg-card">
                  <EmptyState illustration="empty-calendar" title="Seleccione un borrador para ver la semana." description="Elija uno en el panel lateral o cree un borrador nuevo." />
                </div>
              )}
            </section>
          </section>
        )}

        <Dialog open={draftOpen} onOpenChange={setDraftOpen}>
          <DialogPopup>
            <DialogHeader><DialogTitle>{editingDraftId ? 'Editar borrador' : 'Nuevo borrador'}</DialogTitle><DialogDescription>Defina el programa, período y un nombre descriptivo.</DialogDescription></DialogHeader>
            <DialogPanel>
              <form onSubmit={submitDraft} className="flex flex-col gap-4">
                <div><Label htmlFor="draft-program">Programa</Label><select id="draft-program" required value={draftForm.program_id} onChange={(event) => setDraftForm((value) => ({ ...value, program_id: event.target.value }))} className={`mt-1 ${SELECT_CLASS}`}><option value="">Seleccione</option>{programs.data?.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}</select></div>
                <div><Label htmlFor="draft-period">Período académico</Label><Input id="draft-period" required maxLength={30} value={draftForm.academic_period} onChange={(event) => setDraftForm((value) => ({ ...value, academic_period: event.target.value }))} /></div>
                <div><Label htmlFor="draft-name">Nombre</Label><Input id="draft-name" required maxLength={120} value={draftForm.name} onChange={(event) => setDraftForm((value) => ({ ...value, name: event.target.value }))} /></div>
                {error && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
                <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setDraftOpen(false)}>Cancelar</Button><Button type="submit" disabled={saveDraft.isPending}>{saveDraft.isPending ? 'Guardando…' : editingDraftId ? 'Guardar cambios' : 'Crear borrador'}</Button></div>
              </form>
            </DialogPanel>
          </DialogPopup>
        </Dialog>

        <Dialog open={blockOpen} onOpenChange={setBlockOpen}>
          <DialogPopup className="sm:max-w-xl">
            <DialogHeader><DialogTitle>{editingBlock ? 'Editar bloque' : 'Agregar bloque'}</DialogTitle><DialogDescription>Cualquier horario entre 06:00 y 23:30 en pasos de 5 minutos (de 15 minutos a 6 horas).</DialogDescription></DialogHeader>
            <DialogPanel>
              <form onSubmit={submitBlock} className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2"><Label htmlFor="block-offering">Oferta académica</Label><select id="block-offering" required value={blockForm.offering_id} onChange={(event) => setBlockForm((value) => ({ ...value, offering_id: event.target.value }))} className={`mt-1 ${SELECT_CLASS}`}><option value="">Seleccione</option>{scopedOfferings.map((item) => <option key={item.id} value={item.id}>{item.subject.code} · {item.subject.name}</option>)}</select></div>
                <div><Label htmlFor="block-group">Grupo</Label><select id="block-group" required value={blockForm.group_id} onChange={(event) => setBlockForm((value) => ({ ...value, group_id: event.target.value }))} className={`mt-1 ${SELECT_CLASS}`}><option value="">Seleccione</option>{scopedGroups.map((item) => <option key={item.id} value={item.id}>{item.code} · Semestre {item.semester}</option>)}</select></div>
                <div><Label htmlFor="block-classroom">Aula</Label><select id="block-classroom" required value={blockForm.classroom_id} onChange={(event) => setBlockForm((value) => ({ ...value, classroom_id: event.target.value }))} className={`mt-1 ${SELECT_CLASS}`}><option value="">Seleccione</option>{activeClassrooms.map((item) => <option key={item.id} value={item.id}>{item.code} · Cap. {item.capacity ?? 'No aplica'}</option>)}</select></div>
                <div><Label htmlFor="block-activity">Actividad</Label><select id="block-activity" value={blockForm.activity_type} onChange={(event) => setBlockForm((value) => ({ ...value, activity_type: event.target.value as ScheduleActivityType }))} className={`mt-1 ${SELECT_CLASS}`}><option value="theory">Teoría</option><option value="practice">Práctica</option></select></div>
                <div><Label htmlFor="block-day">Día</Label><select id="block-day" value={blockForm.weekday} onChange={(event) => setBlockForm((value) => ({ ...value, weekday: event.target.value as ScheduleWeekday }))} className={`mt-1 ${SELECT_CLASS}`}>{SCHEDULE_WEEKDAYS.map((day) => <option key={day.value} value={day.value}>{day.label}</option>)}</select></div>
                <div><Label htmlFor="block-start">Inicio</Label><Input id="block-start" type="time" step={300} min="06:00" max="23:30" required value={blockForm.start_time} onChange={(event) => setBlockForm((value) => ({ ...value, start_time: event.target.value }))} className="mt-1" /></div>
                <div><Label htmlFor="block-end">Fin</Label><Input id="block-end" type="time" step={300} min="06:00" max="23:30" required value={blockForm.end_time} aria-invalid={Boolean(blockFormError)} aria-describedby="block-time-help" onChange={(event) => setBlockForm((value) => ({ ...value, end_time: event.target.value }))} className="mt-1" /></div>
                <div className="sm:col-span-2 flex flex-wrap items-center gap-2" role="group" aria-label="Duración rápida">
                  <span className="text-sm text-muted-foreground">Duración:</span>
                  {BLOCK_DURATION_PRESETS.map((minutes) => (
                    <Button key={minutes} type="button" size="sm" variant="outline" onClick={() => setBlockForm((value) => ({ ...value, end_time: addMinutes(value.start_time, minutes) }))}>{minutes} min</Button>
                  ))}
                </div>
                <p id="block-time-help" className={`sm:col-span-2 text-xs ${blockFormError ? 'text-destructive-foreground' : 'text-muted-foreground'}`}>{blockFormError || `Duración: ${blockDurationMinutes(blockForm.start_time, blockForm.end_time)} minutos.`}</p>
                <div className="sm:col-span-2"><Label htmlFor="block-hours">Horas académicas que se pagan</Label><Input id="block-hours" type="number" min={1} max={12} step={1} placeholder={prefilledHours ? String(prefilledHours) : ''} value={blockForm.academic_hours} onChange={(event) => setBlockForm((value) => ({ ...value, academic_hours: event.target.value }))} aria-describedby="block-hours-help" className="mt-1" />
                  <p id="block-hours-help" className="mt-1 text-xs text-muted-foreground">
                    {blockForm.academic_hours.trim()
                      ? `Se pagarán ${blockForm.academic_hours} hora(s) académica(s) por clase.`
                      : prefilledHours && keepsLegacyHours
                        ? `Vacío = mantiene lo que paga hoy: ${prefilledHours} hora(s) académica(s) (regla anterior, minutos ÷ 45). Escriba un valor para fijarlo.`
                        : prefilledHours
                        ? `Vacío = ${prefilledHours} hora(s) académica(s) (duración ÷ ${academicHourMinutes} min). Puede corregirlo.`
                        : 'Se calculan a partir de la duración.'}
                  </p>
                </div>
                {error && <p role="alert" className="sm:col-span-2 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
                <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="outline" onClick={() => setBlockOpen(false)}>Cancelar</Button><Button type="submit" disabled={saveBlock.isPending}>{saveBlock.isPending ? 'Guardando…' : 'Guardar bloque'}</Button></div>
              </form>
            </DialogPanel>
          </DialogPopup>
        </Dialog>

        <Dialog open={assignmentOpen} onOpenChange={setAssignmentOpen}>
          <DialogPopup className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{assignmentAtEffectiveDate ? 'Reemplazar docente' : 'Asignar docente'}</DialogTitle>
              <DialogDescription>
                {assignmentBlock ? `${assignmentBlock.offering.subject.name} · ${assignmentBlock.group.code}` : 'Seleccione un bloque.'}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <form onSubmit={submitAssignment} className="flex flex-col gap-4" aria-busy={saveAssignment.isPending}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="assignment-from">Vigente desde</Label>
                    <Input
                      id="assignment-from"
                      type="date"
                      required
                      value={assignmentForm.effective_from}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? 'assignment-error' : undefined}
                      onChange={(event) => { setAssignmentForm((value) => ({ ...value, effective_from: event.target.value })); setTeacherPage(1) }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="assignment-to">Vigente hasta (opcional)</Label>
                    <Input
                      id="assignment-to"
                      type="date"
                      min={assignmentForm.effective_from}
                      value={assignmentForm.effective_to}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? 'assignment-error' : undefined}
                      onChange={(event) => { setAssignmentForm((value) => ({ ...value, effective_to: event.target.value })); setTeacherPage(1) }}
                    />
                  </div>
                </div>
                {assignmentAtEffectiveDate && (
                  <p className="rounded-md border border-warning/32 bg-warning/4 p-3 text-sm text-warning-foreground">
                    Reemplazará a {assignmentAtEffectiveDate.teacher_name}. {replacementWarning(assignmentForm.effective_from)}
                  </p>
                )}
                <div>
                  <Label htmlFor="assignment-teacher">Docente compatible</Label>
                  <TeacherCombobox
                    id="assignment-teacher"
                    teachers={compatibleTeachers.data?.items ?? []}
                    value={assignmentForm.teacher_ci}
                    onChange={(ci) => setAssignmentForm((value) => ({ ...value, teacher_ci: ci }))}
                    search={teacherSearch}
                    onSearchChange={(value) => { setTeacherSearch(value); setTeacherPage(1) }}
                    loading={compatibleTeachers.isLoading}
                    emptyMessage="No existe un docente con disponibilidad completa y sin cruces para este bloque e intervalo."
                    page={teacherPage}
                    pageCount={compatiblePageCount}
                    onPageChange={setTeacherPage}
                    invalid={Boolean(error)}
                    describedBy={error ? 'assignment-error' : 'assignment-teacher-help'}
                  />
                  <p id="assignment-teacher-help" className="mt-1 text-xs text-muted-foreground">Solo se listan docentes con disponibilidad completa y sin cruces en este bloque.</p>
                </div>
                {compatibleTeachers.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudieron consultar los docentes compatibles.</p>}
                {compatibleTeachers.isLoading && <p role="status" className="sr-only">Buscando docentes con disponibilidad…</p>}
                {error && <p id="assignment-error" role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setAssignmentOpen(false)}>Cancelar</Button>
                  <Button type="submit" disabled={saveAssignment.isPending || !assignmentForm.teacher_ci || compatibleTeachers.isLoading}>
                    {saveAssignment.isPending ? 'Guardando…' : assignmentAtEffectiveDate ? 'Confirmar reemplazo' : 'Asignar docente'}
                  </Button>
                </div>
              </form>
            </DialogPanel>
          </DialogPopup>
        </Dialog>

        <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
          <DialogPopup className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Historial de asignaciones</DialogTitle>
              <DialogDescription>
                {assignmentBlock ? `${assignmentBlock.offering.subject.name} · ${assignmentBlock.group.code}` : 'Bloque seleccionado'}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {assignmentHistories.isLoading ? (
                <p role="status" className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Cargando historial…</p>
              ) : !selectedHistory.length ? (
                <p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Este bloque todavía no tiene asignaciones.</p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {selectedHistory.map((assignment) => <li key={assignment.id} className="rounded-md border p-3 text-sm">
                    <p className="font-semibold text-foreground">{assignment.teacher_name}</p>
                    <p className="text-muted-foreground">{assignment.effective_from} — {assignment.effective_to ?? 'Sin fecha final'}</p>
                  </li>)}
                </ol>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>

        <Dialog open={publicationOpen} onOpenChange={setPublicationOpen}>
          <DialogPopup className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Revisar publicación completa</DialogTitle>
              <DialogDescription>
                La vista previa valida y sella todo el borrador. No se publican bloques individuales.
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <form
                className="flex flex-col gap-4"
                aria-busy={previewPublication.isPending || publishDraft.isPending}
                onSubmit={(event) => {
                  event.preventDefault()
                  setError(null)
                  previewPublication.mutate(publicationEffectiveFrom, {
                    onError: (caught) => setError(errorMessage(caught)),
                  })
                }}
              >
                <div>
                  <Label htmlFor="publication-effective-from">Fecha efectiva</Label>
                  <Input
                    id="publication-effective-from"
                    type="date"
                    required
                    autoFocus
                    value={publicationEffectiveFrom}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'publication-error' : 'publication-effective-help'}
                    onChange={(event) => {
                      setPublicationEffectiveFrom(event.target.value)
                      previewPublication.reset()
                    }}
                  />
                  <p id="publication-effective-help" className="mt-1 text-xs text-muted-foreground">
                    Las fechas retroactivas se bloquean cuando ya existen datos operativos afectados.
                  </p>
                </div>
                <Button type="submit" variant="outline" disabled={previewPublication.isPending || !publicationEffectiveFrom}>
                  {previewPublication.isPending ? 'Validando…' : 'Generar vista previa vinculante'}
                </Button>
                {previewPublication.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo generar la vista previa.</p>}
                {previewPublication.data && (
                  <section aria-labelledby="publication-preview-title" className="flex flex-col gap-4 rounded-lg border p-4">
                    <div>
                      <h3 id="publication-preview-title" className="font-semibold text-foreground">Resumen sellado</h3>
                      <p className="text-sm text-muted-foreground">
                        Secuencia {previewPublication.data.sequence} · {previewPublication.data.block_count} bloques · {previewPublication.data.assignment_count} intervalos docentes
                      </p>
                      <p className="mt-1 break-all font-mono text-xs text-muted-foreground">Digest: {previewPublication.data.digest}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      {publicationDiffItems(previewPublication.data.diff).map((item) => (
                        <p key={item.key} className={`rounded p-2 ${item.className}`}>
                          {item.label}: <strong>{item.value}</strong>
                        </p>
                      ))}
                    </div>
                    {previewPublication.data.diff.workload_changes.length > 0 && (
                      <div>
                        <h4 className="text-sm font-semibold">Cambios de carga semanal</h4>
                        <ul className="mt-2 flex flex-col gap-1 text-sm">
                          {previewPublication.data.diff.workload_changes.map((item) => <li key={item.teacher_ci}>
                            {item.teacher_name}: {item.total_minutes_week > 0 ? '+' : ''}{item.total_minutes_week} min
                          </li>)}
                        </ul>
                      </div>
                    )}
                    {previewPublication.data.blockers.length > 0 && (
                      <div role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">
                        <h4 className="font-semibold">Publicación bloqueada</h4>
                        <ul className="mt-2 list-disc pl-5">
                          {previewPublication.data.blockers.map((blocker) => <li key={`${blocker.category}-${blocker.message}`}>
                            {blocker.message} ({blocker.count})
                          </li>)}
                        </ul>
                      </div>
                    )}
                    <div role="note" className="rounded-md border border-warning/32 bg-warning/4 p-3 text-sm text-warning-foreground">
                      <h4 className="font-semibold">Límite operativo</h4>
                      <ul className="mt-2 list-disc pl-5">
                        {previewPublication.data.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                      </ul>
                    </div>
                  </section>
                )}
                <section aria-labelledby="payroll-simulation-title" className="flex flex-col gap-2 rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id="payroll-simulation-title" className="font-semibold text-foreground">Simulador de planilla</h3>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={simulatePayroll.isPending || !publicationEffectiveFrom}
                      onClick={() => {
                        const [year, month] = publicationEffectiveFrom.split('-').map(Number)
                        simulatePayroll.mutate({ effective_from: publicationEffectiveFrom, month, year })
                      }}
                    >
                      {simulatePayroll.isPending ? 'Simulando…' : 'Simular planilla'}
                    </Button>
                  </div>
                  <p className="text-sm text-muted-foreground">Calcula cuánto cobraría cada docente en el mes de la fecha efectiva si publicás este borrador. No publica nada.</p>
                  {simulatePayroll.isError && <p role="alert" className="text-sm text-destructive-foreground">{apiErrorText(simulatePayroll.error, 'No se pudo simular la planilla.')}</p>}
                  {simulatePayroll.data && simulatePayroll.data.effective_from === publicationEffectiveFrom && (
                    <>
                      <p className="text-sm text-muted-foreground">Pago base de {simulatePayroll.data.month}/{simulatePayroll.data.year} (antes de descuentos por asistencia), publicando desde {simulatePayroll.data.effective_from}.</p>
                      <ImpactTable teachers={simulatePayroll.data.teachers} caption="Simulación de planilla por docente" />
                    </>
                  )}
                </section>
                {error && <p id="publication-error" role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setPublicationOpen(false)}>Cancelar</Button>
                  {previewPublication.data?.can_publish && (
                    <Button
                      ref={publishConfirmRef}
                      type="button"
                      disabled={publishDraft.isPending}
                      onClick={() => void publishReviewedDraft()}
                    >
                      {publishDraft.isPending ? 'Publicando…' : 'Publicar borrador completo'}
                    </Button>
                  )}
                </div>
              </form>
            </DialogPanel>
          </DialogPopup>
        </Dialog>

        <Dialog open={publicationHistoryOpen} onOpenChange={setPublicationHistoryOpen}>
          <DialogPopup className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>Historial de publicaciones</DialogTitle>
              <DialogDescription>Las revisiones publicadas son inmutables.</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {publications.isLoading && <p role="status" className="rounded-md bg-muted/40 p-3 text-sm">Cargando publicaciones…</p>}
              {publications.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo cargar el historial.</p>}
              {!publications.isLoading && !publications.isError && !publications.data?.length && (
                <p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Todavía no existen publicaciones.</p>
              )}
              {publications.data && publications.data.length > 0 && (
                <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                  <nav aria-label="Revisiones publicadas">
                    <ul className="flex flex-col gap-2">
                      {publications.data.map((publication) => <li key={publication.id}>
                        <button
                          type="button"
                          aria-pressed={selectedPublication?.id === publication.id}
                          onClick={() => setSelectedPublicationId(publication.id)}
                          className="w-full rounded-md border p-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 aria-pressed:border-info/32 aria-pressed:bg-info/4"
                        >
                          <span className="block font-semibold">{publication.academic_period}</span>
                          <span className="text-muted-foreground">{publication.effective_from} · Rev. {publication.sequence}</span>
                        </button>
                      </li>)}
                    </ul>
                  </nav>
                  {selectedPublication && (
                    <section aria-labelledby="publication-detail-title" className="rounded-lg border p-4">
                      <h3 id="publication-detail-title" className="font-semibold">Detalle inmutable</h3>
                      <p className="mt-1 text-sm text-muted-foreground">{selectedPublication.blocks.length} bloques · Fuente #{selectedPublication.source_draft_id}</p>
                      <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{selectedPublication.content_digest}</p>
                      <ul className="mt-4 flex max-h-56 flex-col gap-2 overflow-y-auto">
                        {selectedPublication.blocks.map((block) => <li key={block.id} className="rounded-md bg-muted/40 p-3 text-sm">
                          <p className="font-semibold">{block.subject_code} · {block.group_code}</p>
                          <p>{block.weekday} {block.start_time.slice(0, 5)}–{block.end_time.slice(0, 5)} · {block.classroom_code}</p>
                          <p className="text-muted-foreground">{block.assignments.map((item) => item.teacher_name).join(' → ')}</p>
                        </li>)}
                      </ul>
                      <div className="mt-4">
                        <Label htmlFor="clone-publication-name">Nombre del nuevo borrador</Label>
                        <Input
                          id="clone-publication-name"
                          required
                          maxLength={120}
                          value={cloneName}
                          aria-invalid={Boolean(error)}
                          aria-describedby={error ? 'clone-error' : undefined}
                          onChange={(event) => setCloneName(event.target.value)}
                        />
                        {error && <p id="clone-error" role="alert" className="mt-2 text-sm text-destructive-foreground">{error}</p>}
                        <Button className="mt-3" type="button" disabled={!cloneName.trim() || clonePublication.isPending} onClick={() => void cloneSelectedPublication()}>
                          {clonePublication.isPending ? 'Clonando…' : 'Clonar como borrador editable'}
                        </Button>
                      </div>
                    </section>
                  )}
                </div>
              )}
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      </div>
      <DragOverlay>{dragLabel ? <div className="rounded-lg border border-info/32 bg-card px-4 py-3 text-sm font-semibold shadow-lg">{dragLabel}</div> : null}</DragOverlay>
    </DragDropProvider>
  )
}
