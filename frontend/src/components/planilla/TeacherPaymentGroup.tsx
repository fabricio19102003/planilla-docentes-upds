import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { TableBody, TableCell, TableRow } from '@/components/ui/table'
import { planillaRowNote } from '@/lib/closedDesignation'
import { cn } from '@/lib/utils'

import { TeacherAmountCell } from './TeacherAmountCell'
import type { PlanillaDetail, TeacherTotal } from './planilla-types'
import type { PaymentOverrides } from './usePaymentOverrides'

interface TeacherPaymentGroupProps {
  teacher: TeacherTotal
  detail: PlanillaDetail
  isBillingPublished: boolean
  selectedTeachers: Set<string>
  toggleTeacherSelection: (teacherCi: string) => void
  overrides: PaymentOverrides
}

export function TeacherPaymentGroup({ teacher, detail, isBillingPublished, selectedTeachers, toggleTeacherSelection, overrides }: TeacherPaymentGroupProps) {
  const { paymentOverrides, setPaymentOverrides, paymentOverrideReasons, setPaymentOverrideReasons, editingOverride, setEditingOverride } = overrides

  return (
    <TableBody>
      {/* Teacher header row */}
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableCell>
          <div className="flex items-center gap-3">
            {isBillingPublished && (
              <Checkbox
                checked={selectedTeachers.has(teacher.teacher_ci)}
                onCheckedChange={() => toggleTeacherSelection(teacher.teacher_ci)}
                aria-label={`Seleccionar ${teacher.teacher_name}`}
              />
            )}
            <div>
              <p className="font-medium text-foreground">{teacher.teacher_name}</p>
              <p className="text-xs tabular-nums text-muted-foreground">CI: {teacher.teacher_ci} · {teacher.designation_count} materia(s)</p>
            </div>
          </div>
        </TableCell>
        <TableCell colSpan={2}>
          {!teacher.has_biometric && <StatusBadge tone="warning">Sin Bio</StatusBadge>}
        </TableCell>
        <TableCell className="text-right tabular-nums text-muted-foreground">{teacher.total_base_hours}h</TableCell>
        <TableCell />
        <TableCell className="text-right font-medium tabular-nums text-foreground">{teacher.total_payable_hours}h</TableCell>
        <TeacherAmountCell
          teacher={teacher}
          paymentOverrides={paymentOverrides}
          setPaymentOverrides={setPaymentOverrides}
          paymentOverrideReasons={paymentOverrideReasons}
          setPaymentOverrideReasons={setPaymentOverrideReasons}
          editingOverride={editingOverride}
          setEditingOverride={setEditingOverride}
        />
      </TableRow>

      {/* Teacher designations */}
      {detail.detail
        .filter(d => d.teacher_ci === teacher.teacher_ci)
        .map(d => (
          <TableRow key={`${d.subject}-${d.group_code}`}>
            <TableCell className="max-w-[260px] truncate pl-8 text-foreground">{d.subject}</TableCell>
            <TableCell><Badge variant="outline">{d.group_code}</Badge></TableCell>
            <TableCell className="text-muted-foreground">{d.semester}</TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">{d.base_monthly_hours}h</TableCell>
            <TableCell className={cn('text-right tabular-nums', d.absent_hours > 0 ? TONE_TEXT.destructive : 'text-muted-foreground')}>
              {d.absent_hours > 0 ? `-${d.absent_hours}h` : '0h'}
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums text-foreground">{d.payable_hours}h</TableCell>
            {planillaRowNote(d) ? (
              <TableCell className="text-right text-muted-foreground">{planillaRowNote(d)}</TableCell>
            ) : (
              <TableCell className="text-right font-medium tabular-nums text-foreground">
                Bs {(d.final_payment ?? d.calculated_payment).toLocaleString('es-BO', { minimumFractionDigits: 2 })}
                {(d.retention_amount ?? 0) > 0 && <span className={cn('ml-1 text-xs', TONE_TEXT.destructive)}>(con retención)</span>}
              </TableCell>
            )}
          </TableRow>
        ))}
    </TableBody>
  )
}
