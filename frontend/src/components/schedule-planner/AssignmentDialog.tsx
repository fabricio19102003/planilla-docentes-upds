import { useState } from 'react'
import type { FormEvent } from 'react'

import { useCompatibleScheduleTeachers, useSaveScheduleAssignment } from '@/api/hooks/useSchedulePlanner'
import type { AcademicScheduleAssignment, AcademicScheduleBlock } from '@/api/types'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { plannerErrorMessage } from '@/lib/schedulePlannerBulk'
import { assignmentForReferenceDate, assignmentPayload, replacementWarning } from '@/lib/schedulePlannerState'

interface AssignmentDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  draftId: number
  block: AcademicScheduleBlock | null
  history: AcademicScheduleAssignment[]
  referenceDate: string
}

/** Assigns or replaces the teacher of one block from a date (the single-block path; bulk replace is separate). */
export function AssignmentDialog({ open, onOpenChange, ...rest }: AssignmentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        <AssignmentBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

function AssignmentBody({ draftId, block, history, referenceDate, onClose }: Omit<AssignmentDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const [form, setForm] = useState({ teacher_ci: '', effective_from: referenceDate, effective_to: '' })
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherPage, setTeacherPage] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const compatibleTeachers = useCompatibleScheduleTeachers(
    draftId, block?.id ?? null, form.effective_from, form.effective_to, teacherSearch, teacherPage,
  )
  const saveAssignment = useSaveScheduleAssignment(draftId, block?.id ?? null)
  const assignmentAtEffectiveDate = assignmentForReferenceDate(history, form.effective_from)
  const compatiblePageCount = Math.max(1, Math.ceil((compatibleTeachers.data?.total ?? 0) / 20))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!block) return
    try {
      await saveAssignment.mutateAsync({
        replace: Boolean(assignmentAtEffectiveDate),
        payload: assignmentPayload(form.teacher_ci, form.effective_from, form.effective_to),
      })
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{assignmentAtEffectiveDate ? 'Reemplazar docente' : 'Asignar docente'}</DialogTitle>
        <DialogDescription>
          {block ? `${block.offering.subject.name} · ${block.group.code}` : 'Elegí un bloque.'}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form onSubmit={submit} className="flex flex-col gap-4" aria-busy={saveAssignment.isPending}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="assignment-from">Vigente desde</Label>
              <Input
                id="assignment-from"
                type="date"
                required
                value={form.effective_from}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'assignment-error' : undefined}
                onChange={(event) => { setForm((value) => ({ ...value, effective_from: event.target.value })); setTeacherPage(1) }}
              />
            </div>
            <div>
              <Label htmlFor="assignment-to">Vigente hasta (opcional)</Label>
              <Input
                id="assignment-to"
                type="date"
                min={form.effective_from}
                value={form.effective_to}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'assignment-error' : undefined}
                onChange={(event) => { setForm((value) => ({ ...value, effective_to: event.target.value })); setTeacherPage(1) }}
              />
            </div>
          </div>
          {assignmentAtEffectiveDate && (
            <p className="rounded-md border border-warning/32 bg-warning/4 p-3 text-sm text-warning-foreground">
              Reemplazará a {assignmentAtEffectiveDate.teacher_name}. {replacementWarning(form.effective_from)}
            </p>
          )}
          <div>
            <Label htmlFor="assignment-teacher">Docente compatible</Label>
            <TeacherCombobox
              id="assignment-teacher"
              teachers={compatibleTeachers.data?.items ?? []}
              value={form.teacher_ci}
              onChange={(ci) => setForm((value) => ({ ...value, teacher_ci: ci }))}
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
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={saveAssignment.isPending || !form.teacher_ci || compatibleTeachers.isLoading}>
              {saveAssignment.isPending ? 'Guardando…' : assignmentAtEffectiveDate ? 'Confirmar reemplazo' : 'Asignar docente'}
            </Button>
          </div>
        </form>
      </DialogPanel>
    </>
  )
}
