import { Pencil, X } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { TONE_TEXT } from '@/components/shared/tones'
import { Button } from '@/components/ui/button'
import { TableCell } from '@/components/ui/table'
import { formatDifference } from '@/lib/planillaAdjustments'
import { ROW_ICON_BUTTON } from '@/lib/touchTarget'
import { cn } from '@/lib/utils'

import { AmountAdjustmentEditor } from './AmountAdjustmentEditor'
import type { TeacherTotal } from './planilla-types'

interface TeacherAmountCellProps {
  teacher: TeacherTotal
  paymentOverrides: Record<string, number>
  setPaymentOverrides: Dispatch<SetStateAction<Record<string, number>>>
  paymentOverrideReasons: Record<string, string>
  setPaymentOverrideReasons: Dispatch<SetStateAction<Record<string, string>>>
  editingOverride: string | null
  setEditingOverride: (teacherCi: string | null) => void
}

const money = (value: number) => value.toLocaleString('es-BO', { minimumFractionDigits: 2 })

export function TeacherAmountCell({ teacher, paymentOverrides, setPaymentOverrides, paymentOverrideReasons, setPaymentOverrideReasons, editingOverride, setEditingOverride }: TeacherAmountCellProps) {
  // `total_payment` is already net of the retention: the gross is the net plus the retention.
  const net = teacher.has_retention ? (teacher.final_payment ?? teacher.total_payment) : teacher.total_payment
  const override = paymentOverrides[teacher.teacher_ci]
  const reason = paymentOverrideReasons[teacher.teacher_ci]
  return (
    <TableCell className="text-right">
      {editingOverride === teacher.teacher_ci ? (
        <AmountAdjustmentEditor
          teacherName={teacher.teacher_name}
          initialAmount={String(override ?? net)}
          initialReason={reason ?? ''}
          onSave={(amount, savedReason) => {
            setPaymentOverrides(prev => ({ ...prev, [teacher.teacher_ci]: amount }))
            setPaymentOverrideReasons(prev => ({ ...prev, [teacher.teacher_ci]: savedReason }))
            setEditingOverride(null)
          }}
          onCancel={() => setEditingOverride(null)}
        />
      ) : (
        <div className="flex flex-col items-end gap-0.5">
          {teacher.has_retention && (
            <>
              <p className="text-xs tabular-nums text-muted-foreground">
                Bruto: Bs {money(net + (teacher.retention_amount ?? 0))}
              </p>
              <p className={cn('text-xs tabular-nums', TONE_TEXT.destructive)}>
                Retención 13%: -Bs {money(teacher.retention_amount ?? 0)}
              </p>
            </>
          )}
          <div className="flex items-center gap-1.5">
            <p
              className={cn(
                'text-base font-semibold tabular-nums',
                override != null ? cn('line-through', TONE_TEXT.destructive) : 'text-foreground',
              )}
            >
              {teacher.has_retention ? 'Neto: ' : ''}Bs {money(net)}
            </p>
            {override != null && (
              <p className={cn('text-base font-semibold tabular-nums', TONE_TEXT.success)}>
                Bs {money(override)}
              </p>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className={ROW_ICON_BUTTON}
              title="Ajustar monto"
              aria-label={`Ajustar monto de ${teacher.teacher_name}`}
              onClick={() => setEditingOverride(teacher.teacher_ci)}
            >
              <Pencil />
            </Button>
            {override != null && (
              <Button
                variant="ghost"
                size="icon-sm"
              className={ROW_ICON_BUTTON}
                title="Quitar ajuste"
                aria-label={`Quitar ajuste de ${teacher.teacher_name}`}
                onClick={() => {
                  setPaymentOverrides(prev => {
                    const next = { ...prev }
                    delete next[teacher.teacher_ci]
                    return next
                  })
                  setPaymentOverrideReasons(prev => {
                    const next = { ...prev }
                    delete next[teacher.teacher_ci]
                    return next
                  })
                }}
              >
                <X />
              </Button>
            )}
          </div>
          {override != null && (
            <>
              <p className="text-xs font-medium tabular-nums text-foreground">{formatDifference(net, override)} respecto de lo calculado</p>
              {reason ? <p className="max-w-64 text-xs text-muted-foreground">Motivo: {reason}</p> : null}
            </>
          )}
        </div>
      )}
    </TableCell>
  )
}
