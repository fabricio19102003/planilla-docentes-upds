import { Pencil } from 'lucide-react'
import { useState } from 'react'

import { usePaymentConcepts, useSavePaymentConcept } from '@/api/hooks/usePayments'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import {
  APPLIES_TO_ITEMS, appliesToLabel, conceptForm, conceptGroups, conceptPatch, conceptProblem, isChargeConcept, paymentPeriodName,
  type AppliesTo, type PaymentConcept, type PaymentPeriod,
} from '@/lib/payments'
import { formatBs } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

function ConceptFormBody({ concept, period, onClose }: { concept: PaymentConcept; period: PaymentPeriod; onClose: () => void }) {
  const [form, setForm] = useState(() => conceptForm(concept))
  const save = useSavePaymentConcept(period)
  const problem = conceptProblem(form)
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((current) => ({ ...current, ...patch })) }
  return (
    <form
      noValidate
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (problem) return
        const patch = conceptPatch(concept, form)
        if (patch) save.mutate({ code: concept.code, patch }, { onSuccess: onClose })
        else onClose()
      }}
    >
      <DialogHeader>
        <DialogTitle>{concept.label}</DialogTitle>
        <DialogDescription>{paymentPeriodName(period)}. El cambio vale para las elecciones nuevas; las solicitudes ya hechas conservan sus montos.</DialogDescription>
      </DialogHeader>
      <DialogPanel className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="concept-amount">Monto por cuota (Bs)</Label>
            <Input id="concept-amount" inputMode="decimal" value={form.amount} onChange={(event) => set({ amount: event.target.value })} />
          </div>
          <div>
            <Label htmlFor="concept-cuotas">Cuotas</Label>
            <Input id="concept-cuotas" inputMode="numeric" value={form.cuotas} onChange={(event) => set({ cuotas: event.target.value })} />
          </div>
        </div>
        {isChargeConcept(concept.code) && (
          <div>
            <Label htmlFor="concept-applies">A quién se cobra</Label>
            <Select value={form.applies_to} items={APPLIES_TO_ITEMS} onValueChange={(value) => { if (value) set({ applies_to: value as AppliesTo }) }}>
              <SelectTrigger id="concept-applies"><SelectValue /></SelectTrigger>
              <SelectPopup>{APPLIES_TO_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
            </Select>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={form.active} onCheckedChange={(checked) => set({ active: Boolean(checked) })} />
          Se cobra en este período
        </label>
        {problem && <p role="alert" className="text-sm text-destructive-foreground">{problem}</p>}
        {save.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar el concepto.')}</AlertTitle></Alert>}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>Cancelar</Button>
        <Button type="submit" loading={save.isPending} disabled={problem !== null}>Guardar</Button>
      </DialogFooter>
    </form>
  )
}

/** Prices and additional charges of a payment period. */
export function ConceptsPanel({ period }: { period: PaymentPeriod }) {
  const query = usePaymentConcepts(period)
  const [editing, setEditing] = useState<PaymentConcept | null>(null)
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Un período nuevo empieza copiando los montos del anterior. Planes, cotizaciones, comprobantes y exportaciones leen estos valores.
      </p>
      {query.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(query.error, 'No se pudieron cargar los precios.')}</AlertTitle></Alert>}
      {!query.data && !query.isError && <p role="status" className="text-sm text-muted-foreground">Cargando precios…</p>}
      {conceptGroups(query.data?.items ?? []).map((group) => (
        <TableCard key={group.title} title={group.title} tableClassName="table-fixed sm:min-w-[640px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="px-4 sm:w-[30%]">Concepto</TableHead>
              <TableHead className="px-4">Por cuota</TableHead>
              <TableHead className="px-4 max-sm:hidden">Cuotas</TableHead>
              <TableHead className="px-4 max-sm:hidden">Total</TableHead>
              <TableHead className="w-[22%] px-4 max-sm:hidden">A quién</TableHead>
              <TableHead className="w-28 px-4 max-sm:w-20"><span className="sr-only">Acciones</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {group.items.map((item) => (
              <TableRow key={item.code}>
                <TableCell className="px-4 py-3 font-medium whitespace-normal text-foreground">
                  {item.label}
                  {!item.active && <Badge variant="outline" size="sm" className="ml-2">No se cobra</Badge>}
                </TableCell>
                <TableCell className="px-4 py-3 tabular-nums">
                  {formatBs(item.amount)}
                  <span className="block text-xs text-muted-foreground sm:hidden">× {item.cuotas}</span>
                </TableCell>
                <TableCell className="px-4 py-3 tabular-nums max-sm:hidden">{item.cuotas}</TableCell>
                <TableCell className="px-4 py-3 tabular-nums max-sm:hidden">{formatBs(item.total)}</TableCell>
                <TableCell className="px-4 py-3 whitespace-normal text-muted-foreground max-sm:hidden">{appliesToLabel(item.applies_to)}</TableCell>
                <TableCell className="px-4 py-3">
                  <Button type="button" size="sm" variant="outline" aria-label={`Editar ${item.label}`} onClick={() => setEditing(item)}>
                    <Pencil aria-hidden="true" /><span className="max-sm:sr-only">Editar</span>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableCard>
      ))}
      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null) }}>
        <DialogPopup className="max-w-md">
          {editing && <ConceptFormBody key={editing.code} concept={editing} period={period} onClose={() => setEditing(null)} />}
        </DialogPopup>
      </Dialog>
    </div>
  )
}
