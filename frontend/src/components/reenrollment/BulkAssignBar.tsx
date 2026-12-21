import { useState } from 'react'

import { useAssignRequestsBulk, useStaff } from '@/api/hooks/useReenrollment'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuth } from '@/context/AuthContext'
import { bulkBlockReason, bulkSummary, failedIds, selectionLabel, type BulkAssignResult } from '@/lib/reenrollmentBulk'
import { apiErrorMessage } from '@/lib/userCredentials'

const FREE = 'none'

/**
 * The bar that appears over the table when rows are marked: «Tomar selección» and «Asignar a…» run one call for the whole
 * selection. Rows the server could not assign stay selected, so they can be retried.
 */
export function BulkAssignBar({ selected, onSelectionChange, onClear }: {
  selected: ReadonlySet<number>
  onSelectionChange: (ids: Set<number>) => void
  onClear: () => void
}) {
  const { user } = useAuth()
  const staff = useStaff()
  const bulk = useAssignRequestsBulk()
  const [result, setResult] = useState<BulkAssignResult | null>(null)
  const blocked = bulkBlockReason(selected.size)
  const items = [{ value: FREE, label: 'Sin responsable' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]

  const run = (userId: number | null) => {
    setResult(null)
    bulk.mutate({ ids: [...selected], userId }, {
      onSuccess: (outcome) => { setResult(outcome); onSelectionChange(new Set(failedIds(outcome))) },
    })
  }

  return (
    <>
      {selected.size > 0 && (
        <div role="region" aria-label="Selección de solicitudes" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-info/30 bg-info/8 px-3 py-2">
          <span className="text-sm font-medium text-foreground">{selectionLabel(selected.size)}</span>
          <Button size="sm" variant="ghost" onClick={() => { setResult(null); onClear() }}>Limpiar</Button>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={bulk.isPending || blocked !== null || !user} aria-describedby={blocked ? 'bulk-block-reason' : undefined}
              onClick={() => user && run(user.id)}>Tomar selección</Button>
            <Select value={null} items={items} disabled={bulk.isPending || blocked !== null || !staff.data}
              onValueChange={(value) => { if (value) run(value === FREE ? null : Number(value)) }}>
              <SelectTrigger size="sm" aria-label="Asignar a…" className="w-48"><SelectValue placeholder="Asignar a…" /></SelectTrigger>
              <SelectPopup>
                {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectPopup>
            </Select>
          </span>
          <DisabledReason id="bulk-block-reason" className="basis-full">{blocked}</DisabledReason>
        </div>
      )}
      {bulk.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(bulk.error, 'No se pudo asignar la selección.')}</AlertTitle></Alert>}
      {result && (
        <Alert variant={result.failed > 0 ? 'warning' : 'success'} role="status"><AlertTitle>{bulkSummary(result, user?.id)}</AlertTitle></Alert>
      )}
    </>
  )
}
