import { CountUp } from '@/components/shared/CountUp'
import type { DesignationKpis } from '@/lib/designationListView'

const formatHoursCount = (value: number) => value.toLocaleString('es-BO', { maximumFractionDigits: 1 })

/** The five counters of the period on one line (they used to be five cards that repeated the same figure). */
export function DesignationSummaryStrip({ kpis, loading }: { kpis: DesignationKpis; loading: boolean }) {
  const figures = [
    { label: 'Designaciones', hint: 'Con los filtros actuales', value: kpis.total },
    { label: 'Vigentes', hint: 'Dando clases hoy', value: kpis.active },
    { label: 'Finalizadas', hint: 'Ya en el historial', value: kpis.finalized },
    { label: 'Horas al mes', hint: 'Suma de las horas mensuales', value: kpis.monthlyHours, format: formatHoursCount },
    { label: 'Con contrato', hint: 'Contrato ya emitido', value: kpis.withContract },
  ]
  return (
    <section aria-label="Resumen de designaciones" className="rounded-xl border bg-card px-4 py-3 shadow-xs/5">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
        {figures.map((figure) => (
          <div key={figure.label} title={figure.hint}>
            <dt className="text-xs text-muted-foreground">{figure.label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground">
              {loading ? '—' : <CountUp value={figure.value} format={figure.format} />}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
