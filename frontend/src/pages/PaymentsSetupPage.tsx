import { useSearchParams } from 'react-router-dom'

import { useReenrollmentWindows } from '@/api/hooks/useReenrollment'
import { ConceptsPanel } from '@/components/payments/ConceptsPanel'
import { ImportPanel } from '@/components/payments/ImportPanel'
import { PlantillasPanel } from '@/components/payments/PlantillasPanel'
import { PageHeader } from '@/components/shared/PageHeader'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import { defaultPaymentPeriod, paymentPeriodFromParams, type PaymentPeriod } from '@/lib/payments'

type Tab = 'importar' | 'plantillas' | 'precios'
const TABS: Tab[] = ['importar', 'plantillas', 'precios']

function options(values: number[], selected: number) {
  const all = values.includes(selected) ? values : [...values, selected].sort((a, b) => a - b)
  return all.map((value) => ({ value: String(value), label: String(value) }))
}

function NumberSelect({ id, label, value, values, onChange }: { id: string; label: string; value: number; values: number[]; onChange: (value: number) => void }) {
  const items = options(values, value)
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select value={String(value)} items={items} onValueChange={(next) => { if (next) onChange(Number(next)) }}>
        <SelectTrigger id={id} className="w-28 min-w-0"><SelectValue /></SelectTrigger>
        <SelectPopup>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
      </Select>
    </div>
  )
}

/** Everything about payments in one place: the joint import, the plantillas and the prices of each period. */
export function PaymentsSetupPage() {
  const [params, setParams] = useSearchParams()
  const windows = useReenrollmentWindows()
  const today = getTodayInBolivia()
  const tab = TABS.find((value) => value === params.get('tab')) ?? 'importar'
  const chosen = paymentPeriodFromParams(params)
  // Reading a period stores its concepts, so none is read before the period of the window is known.
  const period: PaymentPeriod | null = chosen ?? (windows.isPending ? null : defaultPaymentPeriod(windows.data, today))
  const year = Number(today.slice(0, 4))

  const set = (values: Record<string, string>) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [name, value] of Object.entries(values)) next.set(name, value)
    return next
  }, { replace: true })
  const setPeriod = (next: PaymentPeriod) => set({ year: String(next.year), period: String(next.period) })

  return (
    <div className="space-y-5">
      <PageHeader
        title="Pagos"
        description="Importa los reportes del portal de pagos, indica qué cobra cada plantilla y define los precios de cada período."
      />
      <Tabs value={tab} onValueChange={(value) => set({ tab: String(value) })}>
        <TabsList>
          <TabsTrigger value="importar">Importar</TabsTrigger>
          <TabsTrigger value="plantillas">Plantillas</TabsTrigger>
          <TabsTrigger value="precios">Precios</TabsTrigger>
        </TabsList>
        <TabsContent value="importar" className="pt-4" keepMounted><ImportPanel /></TabsContent>
        {(['plantillas', 'precios'] as const).map((value) => (
          <TabsContent key={value} value={value} className="space-y-4 pt-4">
            {period ? (
              <>
                <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Período de pago">
                  <NumberSelect id="payment-setup-year" label="Año" value={period.year} values={[year - 1, year, year + 1, year + 2]}
                    onChange={(next) => setPeriod({ ...period, year: next })} />
                  <NumberSelect id="payment-setup-period" label="Período" value={period.period} values={[1, 2, 3, 4]}
                    onChange={(next) => setPeriod({ ...period, period: next })} />
                </div>
                {value === 'plantillas' ? <PlantillasPanel period={period} /> : <ConceptsPanel period={period} />}
              </>
            ) : <p role="status" className="text-sm text-muted-foreground">Cargando el período de pago…</p>}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}
