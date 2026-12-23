import type { AcademicScheduleAssignment, AcademicScheduleBlock } from '@/api/types'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { formatDmy } from '@/lib/schedulePlannerBulk'

export function AssignmentHistoryDialog({
  open,
  onOpenChange,
  block,
  history,
  loading,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  block: AcademicScheduleBlock | null
  history: AcademicScheduleAssignment[]
  loading: boolean
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Historial de asignaciones</DialogTitle>
          <DialogDescription>
            {block ? `${block.offering.subject.name} · ${block.group.code}` : 'Bloque seleccionado'}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {loading ? (
            <p role="status" className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Cargando historial…</p>
          ) : !history.length ? (
            <p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Este bloque todavía no tiene asignaciones.</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {history.map((assignment) => <li key={assignment.id} className="rounded-md border p-3 text-sm">
                <p className="font-semibold text-foreground">{assignment.teacher_name}</p>
                <p className="text-muted-foreground">{formatDmy(assignment.effective_from)} — {assignment.effective_to ? formatDmy(assignment.effective_to) : 'Sin fecha final'}</p>
              </li>)}
            </ol>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  )
}
