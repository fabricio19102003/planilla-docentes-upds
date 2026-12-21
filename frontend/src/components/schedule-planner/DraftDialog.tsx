import { useState } from 'react'
import type { FormEvent } from 'react'

import { useSaveScheduleDraft } from '@/api/hooks/useSchedulePlanner'
import type { AcademicProgram, AcademicScheduleDraft } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { draftFormProblem, draftMissingFields } from '@/lib/scheduleDraftForm'
import { plannerErrorMessage } from '@/lib/schedulePlannerBulk'

interface DraftDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The draft being edited, or null to create a new one. */
  draft: AcademicScheduleDraft | null
  programs: AcademicProgram[]
  onSaved: (draftId: number) => void
}

export function DraftDialog({ open, onOpenChange, draft, programs, onSaved }: DraftDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DraftDialogBody draft={draft} programs={programs} onClose={() => onOpenChange(false)} onSaved={onSaved} />
      </DialogPopup>
    </Dialog>
  )
}

// Mounted only while the dialog is open, so the form starts fresh every time.
function DraftDialogBody({ draft, programs, onClose, onSaved }: Pick<DraftDialogProps, 'draft' | 'programs' | 'onSaved'> & { onClose: () => void }) {
  const saveDraft = useSaveScheduleDraft()
  const [form, setForm] = useState(() => ({
    program_id: draft ? String(draft.program_id) : '',
    academic_period: draft?.academic_period ?? '',
    name: draft?.name ?? '',
  }))
  const [error, setError] = useState<string | null>(null)
  // After a first attempt, the fields still empty are marked and clear as they get filled.
  const [attempted, setAttempted] = useState(false)
  const invalid = attempted ? draftMissingFields(form) : []
  const errorId = 'draft-form-error'
  const programItems = programs.filter((item) => item.active).map((item) => ({ value: String(item.id), label: `${item.code} · ${item.name}` }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // The form is not natively validated (no browser bubble, and a Base UI select cannot be): one message lists every missing field.
    const problem = draftFormProblem(form)
    if (problem) {
      setAttempted(true)
      setError(problem)
      return
    }
    try {
      const saved = await saveDraft.mutateAsync({ id: draft?.id, payload: {
        program_id: Number(form.program_id), academic_period: form.academic_period, name: form.name,
      } })
      onSaved(saved.id)
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  return (
    <>
      <DialogHeader><DialogTitle>{draft ? 'Editar borrador' : 'Nuevo borrador'}</DialogTitle><DialogDescription>Define el programa, período y un nombre descriptivo.</DialogDescription></DialogHeader>
      <DialogPanel>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <div><Label htmlFor="draft-program">Programa *</Label><Select value={form.program_id || null} items={programItems} onValueChange={(value) => setForm((current) => ({ ...current, program_id: value ?? '' }))}><SelectTrigger id="draft-program" className="mt-1" aria-invalid={invalid.includes('program_id')} aria-describedby={error ? errorId : undefined}><SelectValue placeholder="Elige…" /></SelectTrigger><SelectPopup>{programItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="draft-period">Período académico *</Label><Input id="draft-period" maxLength={30} aria-invalid={invalid.includes('academic_period')} aria-describedby={error ? errorId : undefined} value={form.academic_period} onChange={(event) => setForm((value) => ({ ...value, academic_period: event.target.value }))} /></div>
          <div><Label htmlFor="draft-name">Nombre *</Label><Input id="draft-name" maxLength={120} aria-invalid={invalid.includes('name')} aria-describedby={error ? errorId : undefined} value={form.name} onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} /></div>
          {error && <p id={errorId} role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={saveDraft.isPending}>{saveDraft.isPending ? 'Guardando…' : draft ? 'Guardar cambios' : 'Crear borrador'}</Button></div>
        </form>
      </DialogPanel>
    </>
  )
}
