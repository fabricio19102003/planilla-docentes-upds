import { useState } from 'react'
import type { FormEvent } from 'react'

import { useSaveScheduleDraft } from '@/api/hooks/useSchedulePlanner'
import type { AcademicProgram, AcademicScheduleDraft } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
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
  const programItems = programs.filter((item) => item.active).map((item) => ({ value: String(item.id), label: `${item.code} · ${item.name}` }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    // A Base UI select is not a native required field, so the empty program is caught here.
    if (!form.program_id) {
      setError('Elegí un programa antes de guardar.')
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
      <DialogHeader><DialogTitle>{draft ? 'Editar borrador' : 'Nuevo borrador'}</DialogTitle><DialogDescription>Definí el programa, período y un nombre descriptivo.</DialogDescription></DialogHeader>
      <DialogPanel>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div><Label htmlFor="draft-program">Programa</Label><Select value={form.program_id || null} items={programItems} onValueChange={(value) => setForm((current) => ({ ...current, program_id: value ?? '' }))}><SelectTrigger id="draft-program" className="mt-1"><SelectValue placeholder="Elegí…" /></SelectTrigger><SelectPopup>{programItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup></Select></div>
          <div><Label htmlFor="draft-period">Período académico</Label><Input id="draft-period" required maxLength={30} value={form.academic_period} onChange={(event) => setForm((value) => ({ ...value, academic_period: event.target.value }))} /></div>
          <div><Label htmlFor="draft-name">Nombre</Label><Input id="draft-name" required maxLength={120} value={form.name} onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} /></div>
          {error && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancelar</Button><Button type="submit" disabled={saveDraft.isPending}>{saveDraft.isPending ? 'Guardando…' : draft ? 'Guardar cambios' : 'Crear borrador'}</Button></div>
        </form>
      </DialogPanel>
    </>
  )
}
