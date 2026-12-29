import { CalendarCog } from 'lucide-react'
import { useState } from 'react'

import { useCorrectBirthDate } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { EARLIEST_BIRTH_DATE, canSaveBirthDate } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

/** The button and dialog with which Registro corrects a wrong or missing birth date, saying why. */
export function BirthDateCorrection({ studentId, birthDate }: { studentId: number; birthDate: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <CalendarCog aria-hidden="true" />Corregir fecha de nacimiento
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-md">
          {open && <CorrectionForm studentId={studentId} birthDate={birthDate} onDone={() => setOpen(false)} />}
        </DialogPopup>
      </Dialog>
    </>
  )
}

/** Mounted only while the dialog is open, so it starts empty every time. */
function CorrectionForm({ studentId, birthDate, onDone }: { studentId: number; birthDate: string | null; onDone: () => void }) {
  const correct = useCorrectBirthDate()
  const [date, setDate] = useState('')
  const [reason, setReason] = useState('')
  const today = getTodayInBolivia()
  const ready = canSaveBirthDate(birthDate, date, reason, today)

  // The popup is a flex column: the form has to be one too, or on small screens its footer falls outside.
  return (
    <form className="flex min-h-0 flex-col" onSubmit={(event) => {
      event.preventDefault()
      if (ready) correct.mutate({ studentId, birth_date: date, reason: reason.trim() }, { onSuccess: onDone })
    }}>
      <DialogHeader>
        <DialogTitle>Corregir fecha de nacimiento</DialogTitle>
        <DialogDescription>
          Revisa el documento del estudiante. Quien todavía no eligió contraseña entra con la fecha corregida.
          Si también está mal en el SAADS antiguo, corrígela allí: una nueva importación la reemplaza.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
        <Field>
          <FieldLabel htmlFor="birth-date-correct">Fecha correcta</FieldLabel>
          <Input id="birth-date-correct" type="date" min={EARLIEST_BIRTH_DATE} max={today} value={date}
            onChange={(event) => setDate(event.target.value)} disabled={correct.isPending} />
        </Field>
        <Field>
          <FieldLabel htmlFor="birth-date-reason">Motivo</FieldLabel>
          <Textarea id="birth-date-reason" maxLength={300} value={reason}
            onChange={(event) => setReason(event.target.value)} disabled={correct.isPending} />
        </Field>
        {correct.isError && (
          <Alert variant="error" role="alert">
            <AlertTitle>{apiErrorMessage(correct.error, 'No se pudo corregir la fecha.')}</AlertTitle>
          </Alert>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={correct.isPending}>Cancelar</Button>
        <Button type="submit" disabled={!ready} loading={correct.isPending}>Guardar fecha</Button>
      </DialogFooter>
    </form>
  )
}
