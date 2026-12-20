import { Check, X } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { checkAdjustment, MAX_REASON_LENGTH } from '@/lib/planillaAdjustments'

interface AmountAdjustmentEditorProps {
  teacherName: string
  initialAmount: string
  initialReason: string
  onSave: (amount: number, reason: string) => void
  onCancel: () => void
}

/** Amount and reason of a manual adjustment: no negative amounts and no adjustment without a reason (FIN H4). */
export function AmountAdjustmentEditor({ teacherName, initialAmount, initialReason, onSave, onCancel }: AmountAdjustmentEditorProps) {
  const [amount, setAmount] = useState(initialAmount)
  const [reason, setReason] = useState(initialReason)
  const [attempted, setAttempted] = useState(false)
  const check = checkAdjustment(amount, reason)
  const errors = attempted ? check.errors : {}
  const amountId = `adjust-amount-${teacherName}`
  const reasonId = `adjust-reason-${teacherName}`

  const save = () => {
    setAttempted(true)
    if (check.amount === null) {
      document.getElementById(check.errors.amount ? amountId : reasonId)?.focus()
      return
    }
    onSave(check.amount, reason.trim())
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center justify-end gap-1.5">
        <span className="text-xs text-muted-foreground">Bs</span>
        <Input
          id={amountId}
          type="number"
          min={0}
          step={0.01}
          aria-label={`Monto del ajuste de ${teacherName}`}
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={errors.amount ? `${amountId}-error` : undefined}
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="w-28"
          inputClassName="text-right tabular-nums"
          size="sm"
          autoFocus
        />
        <Button variant="ghost" size="icon-xs" title="Confirmar ajuste" aria-label="Confirmar ajuste" onClick={save}>
          <Check />
        </Button>
        <Button variant="ghost" size="icon-xs" title="Cancelar" aria-label="Cancelar ajuste" onClick={onCancel}>
          <X />
        </Button>
      </div>
      {errors.amount && <p id={`${amountId}-error`} className="max-w-64 text-right text-xs text-destructive-foreground">{errors.amount}</p>}
      <Input
        id={reasonId}
        aria-label={`Motivo del ajuste de ${teacherName}`}
        aria-invalid={errors.reason ? true : undefined}
        aria-describedby={errors.reason ? `${reasonId}-error` : undefined}
        placeholder="Motivo del ajuste (obligatorio)"
        maxLength={MAX_REASON_LENGTH + 1}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        className="w-64"
        size="sm"
      />
      {errors.reason && <p id={`${reasonId}-error`} className="max-w-64 text-right text-xs text-destructive-foreground">{errors.reason}</p>}
    </div>
  )
}
