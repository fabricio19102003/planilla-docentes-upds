import { useState } from 'react'

import { useReviewSettings, useSaveReviewSettings } from '@/api/hooks/useMigrationDocuments'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { SETTINGS_LIMITS, settingProblem, type ReviewSettings } from '@/lib/migrationReviewQueue'
import { apiErrorMessage } from '@/lib/userCredentials'

const FIELDS: { key: keyof ReviewSettings; label: string; hint: string }[] = [
  { key: 'proof_validity_days', label: 'Días de vigencia de la constancia', hint: 'Se aplica a las que apruebes desde ahora sin fecha de vencimiento. Las ya aprobadas no cambian.' },
  { key: 'daily_upload_limit', label: 'Envíos por estudiante en 24 horas', hint: 'Al llegar al límite, el estudiante no puede subir otro documento hasta más tarde.' },
]

interface SettingsFormProps {
  initial: ReviewSettings
  save: ReturnType<typeof useSaveReviewSettings>
  onCancel: () => void
  onSaved: () => void
}

function SettingsForm({ initial, save, onCancel, onSaved }: SettingsFormProps) {
  const [values, setValues] = useState({ proof_validity_days: String(initial.proof_validity_days), daily_upload_limit: String(initial.daily_upload_limit) })
  const invalid = FIELDS.some(({ key }) => settingProblem(key, values[key]) !== null)
  return (
    <form
      noValidate
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (invalid || save.isPending) return
        save.mutate({ proof_validity_days: Number(values.proof_validity_days), daily_upload_limit: Number(values.daily_upload_limit) }, { onSuccess: onSaved })
      }}
    >
      <DialogPanel>
        <div className="grid gap-4">
          {FIELDS.map(({ key, label, hint }) => {
            const problem = settingProblem(key, values[key])
            const [min, max] = SETTINGS_LIMITS[key]
            return (
              <div key={key}>
                <label htmlFor={`setting-${key}`} className="mb-1 block text-sm font-medium">{label}</label>
                <Input
                  id={`setting-${key}`}
                  type="number"
                  inputMode="numeric"
                  min={min}
                  max={max}
                  step={1}
                  className="w-32"
                  value={values[key]}
                  aria-invalid={problem !== null}
                  aria-describedby={`setting-${key}-hint`}
                  onChange={(event) => setValues({ ...values, [key]: event.target.value })}
                />
                <p id={`setting-${key}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p>
                {problem && <p role="alert" className="mt-1 text-xs text-destructive-foreground">{problem}</p>}
              </div>
            )
          })}
          {save.isError && <p role="alert" className="m-0 text-sm text-destructive-foreground">{apiErrorMessage(save.error, 'No se pudo guardar la configuración.')}</p>}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={save.isPending}>Cancelar</Button>
        <Button type="submit" loading={save.isPending} disabled={invalid}>Guardar</Button>
      </DialogFooter>
    </form>
  )
}

/** Mounted only while the dialog is open, so it always starts from the stored values. */
function SettingsBody(props: Omit<SettingsFormProps, 'initial'>) {
  const settings = useReviewSettings()
  if (settings.data) return <SettingsForm initial={settings.data} {...props} />
  return (
    <DialogPanel>
      {settings.isError ? (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="m-0 text-sm text-destructive-foreground">{apiErrorMessage(settings.error, 'No se pudo cargar la configuración.')}</p>
          <Button size="sm" variant="outline" onClick={() => void settings.refetch()}>Reintentar</Button>
        </div>
      ) : (
        <div role="status" aria-label="Cargando configuración" className="grid gap-3"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
      )}
    </DialogPanel>
  )
}

export function ReviewSettingsDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const save = useSaveReviewSettings()
  const close = () => {
    save.reset()
    onClose()
  }
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !save.isPending) close() }}>
      <DialogPopup className="max-w-md" closeProps={{ 'aria-label': 'Cerrar' }}>
        <DialogHeader>
          <DialogTitle>Configuración de la revisión</DialogTitle>
          <DialogDescription>Los envíos diarios valen para todos los estudiantes; la constancia es solo de extranjeros.</DialogDescription>
        </DialogHeader>
        {open && <SettingsBody save={save} onCancel={close} onSaved={() => { close(); onSaved() }} />}
      </DialogPopup>
    </Dialog>
  )
}
