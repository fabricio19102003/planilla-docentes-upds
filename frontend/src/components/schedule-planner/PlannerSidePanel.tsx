import { Archive, ChevronDown, Pencil } from 'lucide-react'
import { useState } from 'react'

import type { AcademicScheduleDraft, ScheduleActivityType, ScheduleWorkloadResponse, SubjectOffering } from '@/api/types'
import { EmptyState } from '@/components/shared/EmptyState'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { formatHours } from '@/lib/displayFormat'
import { draftChoices, draftStatusTone, filterOfferings, offeringSections, workloadSegments } from '@/lib/schedulePlannerView'
import { cn } from '@/lib/utils'

import { OfferingCard } from './OfferingCard'
import { isoDatesAsDmy } from './plannerUi'
import { WorkloadBar } from './WorkloadBar'

/** Left column: draft and reference date pickers, the activities to drag into the grid and the weekly load per teacher. */
export function PlannerSidePanel({
  drafts,
  draftId,
  selectedDraft,
  onSelectDraft,
  editable,
  onEditDraft,
  onArchiveDraft,
  referenceDate,
  onReferenceDateChange,
  assignmentsLoading,
  offerings,
  onAddOffering,
  workload,
}: {
  drafts: AcademicScheduleDraft[]
  draftId: number | null
  selectedDraft: AcademicScheduleDraft | null
  onSelectDraft: (id: number | null) => void
  editable: boolean
  onEditDraft: () => void
  onArchiveDraft: () => void
  referenceDate: string
  onReferenceDateChange: (value: string) => void
  assignmentsLoading: boolean
  offerings: SubjectOffering[]
  onAddOffering: (offeringId: number, activityType: ScheduleActivityType) => void
  workload: { isLoading: boolean; isError: boolean; data: ScheduleWorkloadResponse | undefined }
}) {
  const draftItems = draftChoices(drafts).map((item) => ({ ...item, label: isoDatesAsDmy(item.label) }))
  const [search, setSearch] = useState('')
  const [semester, setSemester] = useState('all')
  const semesters = [...new Set(offerings.map((offering) => offering.semester))].sort((a, b) => a - b)
  const semesterItems = [{ value: 'all', label: 'Todos los semestres' }, ...semesters.map((value) => ({ value: String(value), label: `${value}.º semestre` }))]
  const filterActive = search.trim() !== '' || semester !== 'all'
  const visible = filterOfferings(offerings, { search, semester: semesters.some((value) => String(value) === semester) ? semester : 'all' })
  const sections = offeringSections(visible)
  return (
    <aside className="flex flex-col gap-4">
      <div className="rounded-xl border bg-card p-4">
        <Label htmlFor="schedule-draft">Borrador activo</Label>
        <Select value={draftId === null ? null : String(draftId)} items={draftItems} onValueChange={(value) => onSelectDraft(value ? Number(value) : null)}>
          <SelectTrigger id="schedule-draft" className="mt-2"><SelectValue placeholder="Elige un borrador" /></SelectTrigger>
          <SelectPopup>
            {draftItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{item.label}</span>
                  <StatusBadge tone={draftStatusTone(item.status)}>{item.statusLabel}</StatusBadge>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {selectedDraft && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <StatusBadge tone={draftStatusTone(selectedDraft.status)}>
              {selectedDraft.status === 'draft' ? 'Borrador' : selectedDraft.status === 'published' ? 'Publicado e inmutable' : 'Archivado'}
            </StatusBadge>
            {editable && <div className="flex gap-1"><Button size="sm" variant="outline" onClick={onEditDraft}><Pencil aria-hidden="true" />Editar</Button><Button size="sm" variant="outline" onClick={onArchiveDraft}><Archive aria-hidden="true" />Archivar</Button></div>}
          </div>
        )}
      </div>
      <div className="rounded-xl border bg-card p-4">
        <Label htmlFor="schedule-reference-date">Fecha de referencia</Label>
        <Input
          id="schedule-reference-date"
          type="date"
          value={referenceDate}
          onChange={(event) => onReferenceDateChange(event.target.value)}
          className="mt-2"
        />
        <p className="mt-2 text-xs text-muted-foreground">Define qué docente y carga semanal se muestran.</p>
        {assignmentsLoading && <p role="status" className="mt-2 text-xs text-muted-foreground">Cargando asignaciones…</p>}
      </div>
      <Tabs defaultValue="activities" className="gap-3">
        <TabsList className="w-full">
          <TabsTrigger value="activities" className="flex-1">Actividades</TabsTrigger>
          <TabsTrigger value="workload" className="flex-1">Carga docente</TabsTrigger>
        </TabsList>
        <TabsContent value="activities">
          <section aria-labelledby="activities-title" className="rounded-xl border bg-muted/40 p-4">
            <h2 id="activities-title" className="font-semibold text-foreground">Actividades disponibles</h2>
            <p className="mb-3 mt-1 text-xs text-muted-foreground">Arrastra una actividad o usa “Agregar al horario”.</p>
            {offerings.length > 0 && (
              <div className="mb-3 flex flex-col gap-2">
                <Input type="search" aria-label="Buscar actividad" placeholder="Buscar por código o materia" value={search} onChange={(event) => setSearch(event.target.value)} />
                <Select value={semester} items={semesterItems} onValueChange={(value) => setSemester(value ?? 'all')}>
                  <SelectTrigger aria-label="Semestre"><SelectValue /></SelectTrigger>
                  <SelectPopup>
                    {semesterItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                  </SelectPopup>
                </Select>
              </div>
            )}
            <div className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto pr-1">
              {sections.map((section) => (
                <Collapsible key={`${section.semester}-${filterActive}`} defaultOpen={filterActive || section.defaultOpen} className="flex flex-col gap-2">
                  <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm font-semibold text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
                    <span>{section.semester}.º semestre<span className="ml-2 text-xs font-normal text-muted-foreground">{section.offerings.length} {section.offerings.length === 1 ? 'materia' : 'materias'}</span></span>
                    <ChevronDown aria-hidden="true" className="size-4 transition-transform group-data-[panel-open]:rotate-180" />
                  </CollapsibleTrigger>
                  <CollapsiblePanel className="flex flex-col gap-2">
                    {section.offerings.flatMap((offering) => (['theory', 'practice'] as const)
                      .filter((type) => (type === 'theory' ? offering.theory_hours : offering.practice_hours) > 0)
                      .map((type) => <OfferingCard key={`${offering.id}-${type}`} offering={offering} activityType={type} disabled={!editable} onAdd={() => onAddOffering(offering.id, type)} />))}
                  </CollapsiblePanel>
                </Collapsible>
              ))}
              {selectedDraft && !offerings.length && <EmptyState illustration="empty-box" className="py-4 md:py-4" title="Sin ofertas" description="No hay ofertas activas para este programa y período." />}
              {selectedDraft && offerings.length > 0 && !visible.length && <p role="status" className="py-4 text-center text-sm text-muted-foreground">Ninguna actividad coincide con la búsqueda.</p>}
              {!selectedDraft && <EmptyState illustration="empty-calendar" className="py-4 md:py-4" title="Sin borrador" description="Elige o crea un borrador para comenzar." />}
            </div>
          </section>
        </TabsContent>
        <TabsContent value="workload">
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
        </TabsContent>
      </Tabs>
    </aside>
  )
}
