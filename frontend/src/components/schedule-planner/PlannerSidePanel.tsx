import { Archive, Pencil } from 'lucide-react'

import type { AcademicScheduleDraft, ScheduleActivityType, ScheduleWorkloadResponse, SubjectOffering } from '@/api/types'
import { EmptyState } from '@/components/shared/EmptyState'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatHours } from '@/lib/displayFormat'
import { draftStatusTone, workloadSegments } from '@/lib/schedulePlannerView'
import { cn } from '@/lib/utils'

import { OfferingCard } from './OfferingCard'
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
  const draftItems = [{ value: null, label: 'Elegí un borrador' }, ...drafts.map((draft) => ({ value: String(draft.id), label: `${draft.name} · ${draft.academic_period}` }))]
  return (
    <aside className="flex flex-col gap-4">
      <div className="rounded-xl border bg-card p-4">
        <Label htmlFor="schedule-draft">Borrador activo</Label>
        <Select value={draftId === null ? null : String(draftId)} items={draftItems} onValueChange={(value) => onSelectDraft(value ? Number(value) : null)}>
          <SelectTrigger id="schedule-draft" className="mt-2"><SelectValue /></SelectTrigger>
          <SelectPopup>
            {draftItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
          </SelectPopup>
        </Select>
        {selectedDraft && (
          <div className="mt-3 flex items-center justify-between gap-2">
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
      <div className="rounded-xl border bg-muted/40 p-4">
        <h2 className="font-semibold text-foreground">Actividades disponibles</h2>
        <p className="mb-3 mt-1 text-xs text-muted-foreground">Arrastrá una actividad o usá “Agregar al horario”.</p>
        <div className="flex flex-col gap-2">
          {offerings.flatMap((offering) => (['theory', 'practice'] as const)
            .filter((type) => (type === 'theory' ? offering.theory_hours : offering.practice_hours) > 0)
            .map((type) => <OfferingCard key={`${offering.id}-${type}`} offering={offering} activityType={type} disabled={!editable} onAdd={() => onAddOffering(offering.id, type)} />))}
          {selectedDraft && !offerings.length && <EmptyState illustration="empty-box" className="py-4 md:py-4" title="Sin ofertas" description="No hay ofertas activas para este programa y período." />}
          {!selectedDraft && <EmptyState illustration="empty-calendar" className="py-4 md:py-4" title="Sin borrador" description="Elegí o creá un borrador para comenzar." />}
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
  )
}
