import { Check, Pencil, X } from 'lucide-react'
import type { Dispatch, SetStateAction } from 'react'
import { TONE_TEXT } from '@/components/shared/tones'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TableCell } from '@/components/ui/table'
import { cn } from '@/lib/utils'

import type { TeacherTotal } from './planilla-types'

interface TeacherAmountCellProps {
  teacher: TeacherTotal
  paymentOverrides: Record<string, number>
  setPaymentOverrides: Dispatch<SetStateAction<Record<string, number>>>
  editingOverride: string | null
  setEditingOverride: (teacherCi: string | null) => void
  overrideValue: string
  setOverrideValue: (value: string) => void
}

export function TeacherAmountCell({ teacher, paymentOverrides, setPaymentOverrides, editingOverride, setEditingOverride, overrideValue, setOverrideValue }: TeacherAmountCellProps) {
  return (
    <TableCell className="text-right">
      {editingOverride === teacher.teacher_ci ? (
        <div className="flex items-center justify-end gap-1.5">
          <span className="text-xs text-muted-foreground">Bs</span>
          <Input
            type="number"
            aria-label={`Ajustar monto de ${teacher.teacher_name}`}
            value={overrideValue}
            onChange={e => setOverrideValue(e.target.value)}
            className="w-28"
            inputClassName="text-right tabular-nums"
            size="sm"
            autoFocus
          />
          <Button
            variant="ghost"
            size="icon-xs"
            title="Confirmar ajuste"
            aria-label="Confirmar ajuste"
            onClick={() => {
              if (overrideValue) {
                setPaymentOverrides(prev => ({ ...prev, [teacher.teacher_ci]: Number(overrideValue) }))
              }
              setEditingOverride(null)
              setOverrideValue('')
            }}
          >
            <Check />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            title="Cancelar"
            aria-label="Cancelar ajuste"
            onClick={() => { setEditingOverride(null); setOverrideValue('') }}
          >
            <X />
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-end gap-0.5">
          {teacher.has_retention && (
            <>
              <p className="text-xs tabular-nums text-muted-foreground line-through">
                Bruto: Bs {teacher.total_payment.toLocaleString('es-BO', { minimumFractionDigits: 2 })}
              </p>
              <p className={cn('text-xs tabular-nums', TONE_TEXT.destructive)}>
                Retención 13%: -Bs {(teacher.retention_amount ?? 0).toLocaleString('es-BO', { minimumFractionDigits: 2 })}
              </p>
            </>
          )}
          <div className="flex items-center gap-1.5">
            <p
              className={cn(
                'text-base font-semibold tabular-nums',
                paymentOverrides[teacher.teacher_ci] != null ? cn('line-through', TONE_TEXT.destructive) : 'text-foreground',
              )}
            >
              {teacher.has_retention ? 'Neto: ' : ''}Bs {(teacher.has_retention ? (teacher.final_payment ?? teacher.total_payment) : teacher.total_payment).toLocaleString('es-BO', { minimumFractionDigits: 2 })}
            </p>
            {paymentOverrides[teacher.teacher_ci] != null && (
              <p className={cn('text-base font-semibold tabular-nums', TONE_TEXT.success)}>
                Bs {paymentOverrides[teacher.teacher_ci].toLocaleString('es-BO', { minimumFractionDigits: 2 })}
              </p>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              title="Ajustar monto"
              aria-label={`Ajustar monto de ${teacher.teacher_name}`}
              onClick={() => {
                setEditingOverride(teacher.teacher_ci)
                setOverrideValue(String(paymentOverrides[teacher.teacher_ci] ?? (teacher.has_retention ? (teacher.final_payment ?? teacher.total_payment) : teacher.total_payment)))
              }}
            >
              <Pencil />
            </Button>
            {paymentOverrides[teacher.teacher_ci] != null && (
              <Button
                variant="ghost"
                size="icon-xs"
                title="Quitar ajuste"
                aria-label={`Quitar ajuste de ${teacher.teacher_name}`}
                onClick={() => {
                  setPaymentOverrides(prev => {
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
        </div>
      )}
    </TableCell>
  )
}
