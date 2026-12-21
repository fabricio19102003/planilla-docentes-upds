import { useMemo, useState } from 'react'
import { CalendarDays, ChevronDown, Download, Printer, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { useDownloadScheduleExcel, useScheduleView } from '@/api/hooks/useAcademicSchedules'
import { useScheduleDrafts } from '@/api/hooks/useSchedulePlanner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { WeeklyScheduleGrid } from '@/components/academic-management/WeeklyScheduleGrid'
import { PeriodSelect } from '@/components/shared/PeriodSelect'
import { useAcademicPeriod } from '@/hooks/useAcademicPeriod'
import { filterBlocksBySubject } from '@/lib/scheduleSubjectFilter'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import {
  blocksOf,
  filterTeacherOptions,
  groupBlocksBySchedule,
  roomOptions,
  semesterSections,
  subjectColor,
  teacherOptions,
} from '@/lib/academicScheduleGrid'
import type { ScheduleFilters, ScheduleSource, ScheduleViewBy } from '@/lib/academicScheduleGrid'

const ALL = 'all'
const SOURCE_ITEMS = [{ value: 'current', label: 'Vigente' }, { value: 'draft', label: 'Borrador' }]
const semesterLabel = (semester: number | null) => (semester === null ? 'Sin semestre' : `${semester}.º semestre`)
const VIEW_BY_ITEMS: { value: ScheduleViewBy; label: string }[] = [
  { value: 'group', label: 'Grupo' }, { value: 'teacher', label: 'Docente' }, { value: 'room', label: 'Aula' },
]
const TEACHERS_PER_PAGE = 20

/** Prints only the schedule on screen (see `@media print` in index.css); the light theme prints best. */
function printSchedule() {
  const root = document.documentElement
  const wasDark = root.classList.contains('dark')
  root.classList.add('printing-schedule')
  root.classList.remove('dark')
  window.addEventListener('afterprint', () => {
    root.classList.remove('printing-schedule')
    if (wasDark) root.classList.add('dark')
  }, { once: true })
  window.print()
}

const errorText = (error: unknown) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  return typeof detail === 'string' ? detail : 'No se pudo cargar el horario. Intente nuevamente.'
}

export function SchedulesSection() {
  // The top-bar search opens this tab with ?subject=, or ?semester= and ?group=.
  const [searchParams, setSearchParams] = useSearchParams()
  const { period, setPeriod, periods, active } = useAcademicPeriod()
  const [source, setSource] = useState<ScheduleSource>('current')
  const [draftId, setDraftId] = useState<number | null>(null)
  const [date, setDate] = useState(getTodayInBolivia())
  const [semester, setSemester] = useState<number | null>(() => Number(searchParams.get('semester')) || null)
  const [group, setGroup] = useState(() => searchParams.get('group') ?? '')
  const subject = searchParams.get('subject') ?? ''
  const [viewBy, setViewBy] = useState<ScheduleViewBy>('group')
  const [teacherCi, setTeacherCi] = useState('')
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherPage, setTeacherPage] = useState(1)
  const [roomCode, setRoomCode] = useState('')
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const drafts = useScheduleDrafts()
  // Semester and group only narrow the view by group; by teacher or room the whole period is read.
  const byGroup = viewBy === 'group'
  const filters: ScheduleFilters = { period, source, draftId, date, semester: byGroup ? semester : null, group: byGroup ? group : '' }
  const view = useScheduleView(filters)
  const download = useDownloadScheduleExcel()

  const semesters = view.data?.semesters ?? []
  const groups = semesters.find((item) => item.semester === semester)?.groups ?? []
  // The subject filter (from the top-bar search) narrows every view; teachers and rooms to pick from stay those of the period.
  const blocks = useMemo(() => filterBlocksBySubject(view.data?.blocks ?? [], subject), [view.data, subject])
  const clearSubject = () => setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('subject'); return next }, { replace: true })
  const schedules = useMemo(() => groupBlocksBySchedule(blocks), [blocks])
  const sections = useMemo(() => semesterSections(schedules), [schedules])
  const teachers = useMemo(() => teacherOptions(view.data?.blocks ?? []), [view.data])
  const matchingTeachers = filterTeacherOptions(teachers, teacherSearch)
  const teacherName = teachers.find((item) => item.ci === teacherCi)?.full_name ?? ''
  const rooms = useMemo(() => roomOptions(view.data?.blocks ?? []), [view.data])
  const roomName = rooms.find((item) => item.value === roomCode)?.label ?? ''
  const focusedBlocks = blocksOf(blocks, viewBy, viewBy === 'teacher' ? teacherCi : roomCode)
  const focusLabel = viewBy === 'teacher' ? `Horario de ${teacherName}` : `Horario del aula ${roomName}`
  const hasPrintable = byGroup ? schedules.length > 0 : focusedBlocks.length > 0
  const subjects = useMemo(() => [...new Set(blocks.map((block) => block.subject_name))].sort(), [blocks])
  const periodDrafts = (drafts.data ?? []).filter((item) => item.academic_period === period && item.status !== 'archived')
  const needsDraft = source === 'draft' && !draftId
  const draftItems = [{ value: null, label: 'Seleccione un borrador' }, ...periodDrafts.map((item) => ({ value: String(item.id), label: item.name }))]
  const semesterItems = [
    { value: ALL, label: 'Todos los semestres' },
    ...semesters.filter((item) => item.semester !== null).map((item) => ({ value: String(item.semester), label: `${semesterLabel(item.semester)} · ${item.groups.length}` })),
  ]
  const groupItems = [{ value: ALL, label: 'Todos los grupos' }, ...groups.map((code) => ({ value: code, label: code }))]

  const runDownload = async () => {
    setDownloadError(null)
    try {
      await download.mutateAsync(filters)
    } catch {
      setDownloadError('No se pudo generar el Excel. Revise los filtros e intente nuevamente.')
    }
  }

  return (
    <section aria-labelledby="schedules-heading" className="flex flex-col gap-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 id="schedules-heading" className="flex items-center gap-2 text-xl font-semibold text-foreground"><CalendarDays aria-hidden="true" className="size-5 text-info-foreground" />Horarios por semestre y grupo</h2>
          <p className="text-sm text-muted-foreground">
            {source === 'current'
              ? 'Horario vigente: el mismo que usa la planilla (teoría desde las designaciones y prácticas desde la última publicación).'
              : 'Borrador: bloques en planificación; no afectan pagos hasta publicarse.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={printSchedule} disabled={!hasPrintable}>
            <Printer aria-hidden="true" />Imprimir / PDF
          </Button>
          <Button onClick={() => void runDownload()} disabled={!view.data?.blocks.length || download.isPending}>
            <Download aria-hidden="true" />{download.isPending ? 'Generando…' : 'Descargar Excel'}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span id="schedule-view-by" className="text-sm font-medium text-foreground">Ver por</span>
        <SegmentedControl aria-labelledby="schedule-view-by">
          {VIEW_BY_ITEMS.map((item) => (
            <SegmentedControlItem
              key={item.value}
              aria-pressed={viewBy === item.value}
              data-pressed={viewBy === item.value ? '' : undefined}
              onClick={() => setViewBy(item.value)}
            >
              {item.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        {viewBy === 'teacher' && (
          <div className="w-72 max-w-full">
            <Label htmlFor="schedule-teacher" className="sr-only">Docente</Label>
            <TeacherCombobox
              id="schedule-teacher"
              teachers={matchingTeachers.slice((teacherPage - 1) * TEACHERS_PER_PAGE, teacherPage * TEACHERS_PER_PAGE)}
              value={teacherCi}
              onChange={(ci) => setTeacherCi(ci)}
              search={teacherSearch}
              onSearchChange={(value) => { setTeacherSearch(value); setTeacherPage(1) }}
              loading={view.isLoading}
              emptyMessage="Ningún docente del período coincide con la búsqueda."
              page={teacherPage}
              pageCount={Math.max(1, Math.ceil(matchingTeachers.length / TEACHERS_PER_PAGE))}
              onPageChange={setTeacherPage}
            />
          </div>
        )}
        {viewBy === 'room' && (
          <div className="w-72 max-w-full">
            <Label htmlFor="schedule-room" className="sr-only">Aula</Label>
            <Select value={roomCode || null} items={rooms} disabled={!rooms.length} onValueChange={(value) => setRoomCode(value ?? '')}>
              <SelectTrigger id="schedule-room"><SelectValue placeholder="Seleccione un aula" /></SelectTrigger>
              <SelectPopup>
                {rooms.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
          </div>
        )}
      </div>

      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6">
        <PeriodSelect id="schedule-period" value={period} periods={periods} activePeriod={active}
          onChange={(next) => { setPeriod(next); setSemester(null); setGroup('') }} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-source">Fuente</Label>
          <Select value={source} items={SOURCE_ITEMS} onValueChange={(value) => { setSource((value ?? 'current') as ScheduleSource); setSemester(null); setGroup('') }}>
            <SelectTrigger id="schedule-source"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {SOURCE_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
        {source === 'draft' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="schedule-draft">Borrador</Label>
            <Select value={draftId === null ? null : String(draftId)} items={draftItems} disabled={drafts.isLoading} onValueChange={(value) => { setDraftId(value ? Number(value) : null); setSemester(null); setGroup('') }}>
              <SelectTrigger id="schedule-draft"><SelectValue /></SelectTrigger>
              <SelectPopup>
                {draftItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-date">Fecha de referencia</Label>
          <Input id="schedule-date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        {byGroup && <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-semester">Semestre</Label>
          <Select value={semester === null ? ALL : String(semester)} items={semesterItems} disabled={!semesters.length} onValueChange={(value) => { setSemester(!value || value === ALL ? null : Number(value)); setGroup('') }}>
            <SelectTrigger id="schedule-semester"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {semesterItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>}
        {byGroup && <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-group">Grupo</Label>
          <Select value={group || ALL} items={groupItems} disabled={semester === null} onValueChange={(value) => setGroup(!value || value === ALL ? '' : value)}>
            <SelectTrigger id="schedule-group"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {groupItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>}
      </div>

      {subject && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="subject-filter">
          <span className="text-muted-foreground">Materia:</span>
          <span className="font-medium text-foreground">{subject}</span>
          <Button type="button" size="sm" variant="outline" onClick={clearSubject}><X aria-hidden="true" />Quitar filtro</Button>
        </div>
      )}
      {downloadError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{downloadError}</p>}
      {needsDraft && <p role="status" className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">Seleccione un borrador para ver sus bloques.</p>}
      {view.isFetching && !needsDraft && <p role="status" className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">{view.isLoading ? 'Cargando horario…' : 'Actualizando horario…'}</p>}
      {view.isError && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">
          <span>{errorText(view.error)}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void view.refetch()}>Reintentar</Button>
        </div>
      )}
      {view.data && !view.isError && !schedules.length && <p className="rounded-xl border bg-card px-4 py-10 text-center text-muted-foreground">No hay clases para este filtro.</p>}
      {viewBy === 'teacher' && view.data && !teacherCi && <p role="status" className="rounded-xl border bg-card px-4 py-10 text-center text-muted-foreground">Elija un docente para ver su horario.</p>}
      {viewBy === 'room' && view.data && !roomCode && <p role="status" className="rounded-xl border bg-card px-4 py-10 text-center text-muted-foreground">Elija un aula para ver su horario.</p>}

      {subjects.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Materias del horario">
          {subjects.map((subject) => {
            const { background: fill, border: edge, text: ink } = subjectColor(subject)
            return <span key={subject} className="rounded-full border border-(--subject-border) bg-(--subject-bg) px-2.5 py-0.5 text-xs font-medium text-(--subject-text)" style={{ '--subject-bg': fill, '--subject-border': edge, '--subject-text': ink } as React.CSSProperties}>{subject}</span>
          })}
          <span className="rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs italic text-muted-foreground">Borde punteado = práctica</span>
        </div>
      )}

      <div id="schedule-print-area" className="flex flex-col gap-5">
        {byGroup && sections.map((section) => (
          <Collapsible
            key={`${section.semester}-${sections.length === 1}`}
            defaultOpen={section.defaultOpen || sections.length === 1}
            className="flex flex-col gap-3"
          >
            <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-lg border bg-muted/40 px-4 py-2.5 text-left text-base font-semibold text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
              <span>{semesterLabel(section.semester)}<span className="ml-2 text-sm font-normal text-muted-foreground">{section.schedules.length} {section.schedules.length === 1 ? 'grupo' : 'grupos'}</span></span>
              <ChevronDown aria-hidden="true" className="size-4 transition-transform group-data-[panel-open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsiblePanel className="flex flex-col gap-5">
              {section.schedules.map((schedule) => (
                <article key={`${schedule.semester}-${schedule.group}`} className="flex flex-col gap-2">
                  <h3 className="text-base font-semibold text-foreground">
                    {semesterLabel(schedule.semester)} · Grupo {schedule.group}
                    <span className="ml-2 text-sm font-normal text-muted-foreground">{schedule.blocks.length} {schedule.blocks.length === 1 ? 'bloque' : 'bloques'}</span>
                  </h3>
                  <WeeklyScheduleGrid blocks={schedule.blocks} label={`Horario de ${semesterLabel(schedule.semester)}, grupo ${schedule.group}`} />
                </article>
              ))}
            </CollapsiblePanel>
          </Collapsible>
        ))}
        {!byGroup && focusedBlocks.length > 0 && (
          <article className="flex flex-col gap-2">
            <h3 className="text-base font-semibold text-foreground">
              {viewBy === 'teacher' ? teacherName : roomName}
              <span className="ml-2 text-sm font-normal text-muted-foreground">{focusedBlocks.length} {focusedBlocks.length === 1 ? 'bloque' : 'bloques'}</span>
            </h3>
            <WeeklyScheduleGrid blocks={focusedBlocks} label={focusLabel} showGroup showRoom={viewBy !== 'room'} />
          </article>
        )}
        {!byGroup && (viewBy === 'teacher' ? teacherCi : roomCode) && view.data && focusedBlocks.length === 0 && (
          <p className="rounded-xl border bg-card px-4 py-10 text-center text-muted-foreground">No hay clases para esta selección.</p>
        )}
      </div>
    </section>
  )
}
