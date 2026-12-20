import { AlertTriangle } from 'lucide-react'
import { useState } from 'react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_REASON_LENGTH, formatDifference } from '@/lib/planillaAdjustments'

export interface PendingAdjustment {
  /** Teacher CI the adjustment is sent under. */
  id: string
  name: string
  original: number
  amount: number
  reason: string
}

interface PendingAdjustmentsAlertProps {
  adjustments: PendingAdjustment[]
  /** Adjustments that came back from a stored planilla carry no reason: one common reason can complete them. */
  onApplyReason?: (ids: string[], reason: string) => void
}

const money = (value: number) => value.toLocaleString('es-BO', { minimumFractionDigits: 2 })

/** The adjustments that will be applied on generate: who, how much changes and why. */
export function PendingAdjustmentsAlert({ adjustments, onApplyReason }: PendingAdjustmentsAlertProps) {
  const [common, setCommon] = useState('')
  if (adjustments.length === 0) return null
  const missing = adjustments.filter((item) => !item.reason.trim())
  return (
    <Alert variant="warning">
      <AlertTriangle />
      <AlertTitle>{adjustments.length} ajuste(s) de monto pendiente(s)</AlertTitle>
      <AlertDescription>
        <p>Estos ajustes se aplicarán al generar la planilla.</p>
        <ul className="mt-1 space-y-0.5 text-xs tabular-nums">
          {adjustments.map((item) => (
            <li key={item.id}>
              <span className="font-medium">{item.name}</span>: Bs {money(item.original)} → Bs {money(item.amount)} ({formatDifference(item.original, item.amount)})
              {' · '}
              {item.reason.trim() ? item.reason : <span className="font-medium">sin motivo</span>}
            </li>
          ))}
        </ul>
        {missing.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="w-full text-xs font-medium">{missing.length} ajuste(s) sin motivo: no se puede generar hasta completarlo.</p>
            {onApplyReason && (
              <>
                <Input
                  aria-label="Motivo para los ajustes sin motivo"
                  placeholder="Motivo común"
                  maxLength={MAX_REASON_LENGTH}
                  value={common}
                  onChange={(event) => setCommon(event.target.value)}
                  className="w-72"
                  size="sm"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!common.trim()}
                  onClick={() => {
                    onApplyReason(missing.map((item) => item.id), common.trim())
                    setCommon('')
                  }}
                >
                  Aplicar a los {missing.length} sin motivo
                </Button>
              </>
            )}
          </div>
        )}
      </AlertDescription>
    </Alert>
  )
}
