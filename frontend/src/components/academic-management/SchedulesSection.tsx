import { useMemo, useState } from 'react'
import { CalendarDays, Download, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { useDownloadScheduleExcel, useScheduleView } from '@/api/hooks/useAcademicSchedules'
import { useScheduleDrafts } from '@/api/hooks/useSchedulePlanner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { WeeklyScheduleGrid } from '@/components/academic-management/WeeklyScheduleGrid'
import { PeriodSelect } from '@/components/shared/PeriodSelect'
import { useAcademicPeriod } from '@/hooks/useAcademicPeriod'
import { filterBlocksBySubject } from '@/lib/scheduleSubjectFilter'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { groupBlocksBySchedule, subjectColor } from '@/lib/academicScheduleGrid'
import type { ScheduleFilters, ScheduleSource } from '@/lib/academicScheduleGrid'

const ALL = 'all'
const SOURCE_ITEMS = [{ value: 'current', label: 'Vigente' }, { value: 'draft', label: 'Borrador' }]
const semesterLabel = (semester: number | null) => (semester === null ? 'Sin semestre' : `${semester}.º semestre`)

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
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const drafts = useScheduleDrafts()
  const filters: ScheduleFilters = { period, source, draftId, date, semester, group }
  const view = useScheduleView(filters)
  const download = useDownloadScheduleExcel()

  const semesters = view.data?.semesters ?? []
  const groups = semesters.find((item) => item.semester === semester)?.groups ?? []
  const blocks = useMemo(() => filterBlocksBySubject(view.data?.blocks ?? [], subject), [view.data, subject])
  const schedules = useMemo(() => groupBlocksBySchedule(blocks), [blocks])
  const subjects = useMemo(() => [...new Set(blocks.map((block) => block.subject_name))].sort(), [blocks])
  const clearSubject = () => setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('subject'); return next }, { replace: true })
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
        <Button onClick={() => void runDownload()} disabled={!view.data?.blocks.length || download.isPending}>
          <Download aria-hidden="true" />{download.isPending ? 'Generando…' : 'Descargar Excel'}
        </Button>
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
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-semester">Semestre</Label>
          <Select value={semester === null ? ALL : String(semester)} items={semesterItems} disabled={!semesters.length} onValueChange={(value) => { setSemester(!value || value === ALL ? null : Number(value)); setGroup('') }}>
            <SelectTrigger id="schedule-semester"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {semesterItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="schedule-group">Grupo</Label>
          <Select value={group || ALL} items={groupItems} disabled={semester === null} onValueChange={(value) => setGroup(!value || value === ALL ? '' : value)}>
            <SelectTrigger id="schedule-group"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {groupItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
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

      {subjects.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Materias del horario">
          {subjects.map((subject) => {
            const { background: fill, border: edge, text: ink } = subjectColor(subject)
            return <span key={subject} className="rounded-full border border-(--subject-border) bg-(--subject-bg) px-2.5 py-0.5 text-xs font-medium text-(--subject-text)" style={{ '--subject-bg': fill, '--subject-border': edge, '--subject-text': ink } as React.CSSProperties}>{subject}</span>
          })}
          <span className="rounded-full border border-dashed border-border px-2.5 py-0.5 text-xs italic text-muted-foreground">Borde punteado = práctica</span>
        </div>
      )}

      {schedules.map((schedule) => (
        <article key={`${schedule.semester}-${schedule.group}`} className="flex flex-col gap-2">
          <h3 className="text-base font-semibold text-foreground">
            {semesterLabel(schedule.semester)} · Grupo {schedule.group}
            <span className="ml-2 text-sm font-normal text-muted-foreground">{schedule.blocks.length} bloques</span>
          </h3>
          <WeeklyScheduleGrid blocks={schedule.blocks} label={`Horario de ${semesterLabel(schedule.semester)}, grupo ${schedule.group}`} />
        </article>
      ))}
    </section>
  )
}
