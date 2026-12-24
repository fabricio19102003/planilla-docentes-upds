import { ChevronDown } from 'lucide-react'
import { useState } from 'react'

import { useIntensiveSettings, useSaveIntensiveSettings } from '@/api/hooks/useIntensiveCourses'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { settingsFormFrom, settingsPayload, settingsProblem, settingsSummary, type SettingsForm, type StaffSettings } from '@/lib/intensiveStaff'
import { formatBs } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const FIELDS: { field: keyof SettingsForm; label: string; hint: string; type: 'decimal' | 'numeric' | 'date' }[] = [
  { field: 'price', label: 'Precio por materia (Bs)', hint: 'Lo que paga cada estudiante. Se copia a cada curso nuevo.', type: 'decimal' },
  { field: 'theory_hourly_rate', label: 'Tarifa por hora de teoría (Bs)', hint: 'Pago al docente por hora teórica.', type: 'decimal' },
  { field: 'practice_hourly_rate', label: 'Tarifa por hora de práctica (Bs)', hint: 'Pago al docente por hora práctica.', type: 'decimal' },
  { field: 'enrollment_starts_on', label: 'Inscripciones desde', hint: 'Se propone al abrir un curso.', type: 'date' },
  { field: 'enrollment_ends_on', label: 'Inscripciones hasta', hint: 'Deja las dos fechas vacías para elegirlas en cada curso.', type: 'date' },
  { field: 'payment_days', label: 'Días para pagar tras el cierre', hint: 'Días después del fin de inscripciones en que el pago todavía vale.', type: 'numeric' },
]

function SettingsFormBody({ settings, onDone }: { settings: StaffSettings; onDone: () => void }) {
  const [form, setForm] = useState(() => settingsFormFrom(settings))
  const [confirming, setConfirming] = useState(false)
  const save = useSaveIntensiveSettings()
  const problem = settingsProblem(form)

  return (
    <form className="space-y-4 rounded-lg border p-4" onSubmit={(event) => { event.preventDefault(); if (!problem) setConfirming(true) }}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map(({ field, label, hint, type }) => (
          <div key={field}>
            <Label htmlFor={`intensive-${field}`}>{label}</Label>
            <Input id={`intensive-${field}`} type={type === 'date' ? 'date' : 'text'} inputMode={type === 'date' ? undefined : type} value={form[field]}
              onChange={(event) => { save.reset(); setForm((current) => ({ ...current, [field]: event.target.value })) }} />
            <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
          </div>
        ))}
      </div>
      {problem && <p className="text-sm text-muted-foreground">{problem}</p>}
      {save.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(save.error, 'No se pudieron guardar los montos.')}</AlertTitle></Alert>}
      <div className="flex gap-2">
        <Button type="submit" disabled={problem !== null || save.isPending}>Guardar montos</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
      <ConfirmAlertDialog
        summary={confirming ? {
          title: 'Guardar montos de cursos intensivos', confirmLabel: 'Guardar',
          rows: [
            { label: 'Precio por materia', value: formatBs(settingsPayload(form).price) },
            { label: 'Hora de teoría', value: formatBs(settingsPayload(form).theory_hourly_rate) },
            { label: 'Hora de práctica', value: formatBs(settingsPayload(form).practice_hourly_rate) },
            { label: 'Días para pagar', value: form.payment_days },
          ],
          consequence: 'El precio y las fechas valen para los cursos nuevos. Las tarifas cambian cuántos inscritos necesita cada curso abierto.',
        } : null}
        pending={save.isPending}
        onConfirm={() => save.mutate(settingsPayload(form), { onSuccess: onDone, onSettled: () => setConfirming(false) })}
        onCancel={() => setConfirming(false)}
      />
    </form>
  )
}

function enrollmentDates(settings: StaffSettings): string {
  return settings.enrollment_starts_on && settings.enrollment_ends_on
    ? `${formatDateInBolivia(settings.enrollment_starts_on)} al ${formatDateInBolivia(settings.enrollment_ends_on)}`
    : 'Se eligen en cada curso'
}

/**
 * Intensive amounts have their own settings, independent of the payroll rates. They are set almost never, so the card is one line
 * with the amounts and «Cambiar montos»; the explanation and the form open under it.
 */
export function SettingsCard() {
  const settings = useIntensiveSettings()
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const data = settings.data
  const rate = (value: number | null) => (value === null ? 'Sin configurar' : formatBs(value))

  return (
    <Card>
      <Collapsible open={open || editing} onOpenChange={setOpen}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 p-4 py-2.5">
          <CollapsibleTrigger className="group/settings flex min-w-0 flex-1 basis-64 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-info/40">
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none group-data-[panel-open]/settings:rotate-180" />
            <span className="min-w-0">
              <CardTitle className="text-base">Montos de cursos intensivos</CardTitle>
              <CardDescription>{data ? settingsSummary(data) : 'Cargando montos…'}</CardDescription>
            </span>
          </CollapsibleTrigger>
          {data && !editing && (
            <Button variant="outline" size="sm" onClick={() => { setOpen(true); setEditing(true) }}>{data.is_configured ? 'Cambiar montos' : 'Configurar montos'}</Button>
          )}
        </CardHeader>
        <CollapsiblePanel>
          <CardContent className="space-y-3 p-4 pt-0">
            <p className="text-sm text-muted-foreground">
              El precio por materia es fijo. Un curso se abre cuando los inscritos que pagaron cubren el pago al docente (horas × tarifa). Las tarifas son propias, independientes de la planilla.
            </p>
            {settings.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(settings.error, 'No se pudieron cargar los montos.')}</AlertTitle></Alert>}
            {!data && !settings.isError && <p role="status" className="text-sm text-muted-foreground">Cargando montos…</p>}
            {data && !data.is_configured && (
              <Alert variant="warning">
                <AlertTitle>Sin configurar</AlertTitle>
                <AlertDescription>Mientras no definas las tarifas por hora de teoría y de práctica no se puede abrir ningún curso intensivo.</AlertDescription>
              </Alert>
            )}
            {data && editing && <SettingsFormBody settings={data} onDone={() => setEditing(false)} />}
            {data && !editing && (
              <dl className="grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
                <div><dt className="text-muted-foreground">Precio por materia</dt><dd className="font-medium">{formatBs(data.price)}</dd></div>
                <div><dt className="text-muted-foreground">Hora de teoría</dt><dd className="font-medium">{rate(data.theory_hourly_rate)}</dd></div>
                <div><dt className="text-muted-foreground">Hora de práctica</dt><dd className="font-medium">{rate(data.practice_hourly_rate)}</dd></div>
                <div><dt className="text-muted-foreground">Inscripciones</dt><dd className="font-medium">{enrollmentDates(data)}</dd></div>
                <div><dt className="text-muted-foreground">Días para pagar</dt><dd className="font-medium">{data.payment_days}</dd></div>
              </dl>
            )}
          </CardContent>
        </CollapsiblePanel>
      </Collapsible>
    </Card>
  )
}
