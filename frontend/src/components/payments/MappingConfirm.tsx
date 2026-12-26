import type { useMapPlantilla } from '@/api/hooks/usePayments'
import { ConfirmAlertDialog } from '@/components/shared/ConfirmAlertDialog'
import { conceptLabel, mappingConflict, paidPlantillaSummary } from '@/lib/payments'

/** Asks before a mapping change that affects waiting requests; cancelling leaves the plantilla as it was. */
export function MappingConfirm({ map, onSaved }: { map: ReturnType<typeof useMapPlantilla>; onSaved?: () => void }) {
  const conflict = mappingConflict(map.error)
  const input = map.variables
  const summary = () => {
    if (!conflict || !input) return null
    if (conflict.paid) return paidPlantillaSummary(input.plantilla, conflict.paid, 'other')
    return {
      title: input.concept === null ? 'Quitar el concepto de una plantilla en uso' : 'Cambiar el concepto de una plantilla en uso',
      confirmLabel: input.concept === null ? 'Quitar el concepto' : 'Cambiar el concepto',
      tone: 'destructive' as const,
      rows: [
        { label: 'Plantilla', value: input.plantilla },
        { label: 'Concepto nuevo', value: conceptLabel(input.concept) },
        { label: 'Solicitudes en espera afectadas', value: String(conflict.affected) },
      ],
      consequence: 'Las que queden distintas pasan a revisión, con el plazo detenido, hasta el siguiente corte de pagos. '
        + 'Este cambio no abre tickets ni envía avisos; las que queden completas se envían a Registro enseguida.',
    }
  }
  return (
    <ConfirmAlertDialog
      summary={summary()}
      onConfirm={() => { if (input) map.mutate({ ...input, confirm: true }, { onSuccess: onSaved }) }}
      onCancel={() => map.reset()}
    />
  )
}
