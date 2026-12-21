import { ChevronRight } from 'lucide-react'

import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_TEXT } from '@/components/shared/tones'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { TableBody, TableCell, TableRow } from '@/components/ui/table'
import { planillaRowNote } from '@/lib/closedDesignation'
import { CHECKBOX_HIT_AREA } from '@/lib/touchTarget'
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
  /** The subjects of the teacher are listed under the row. */
  expanded: boolean
  onToggleExpanded: () => void
}

/** Base hours and absences under the hours to pay, so one column says what three used to. */
function HoursCell({ payable, base, absent }: { payable: number; base: number; absent: number }) {
  return (
    <TableCell className="text-right tabular-nums">
      <span className="font-medium text-foreground">{payable}h</span>
      <span className="mt-1 block text-xs text-muted-foreground">
        base {base}h{absent > 0 && <span className={TONE_TEXT.destructive}> · −{absent}h</span>}
      </span>
    </TableCell>
  )
}

export function TeacherPaymentGroup({ teacher, detail, isBillingPublished, selectedTeachers, toggleTeacherSelection, overrides, expanded, onToggleExpanded }: TeacherPaymentGroupProps) {
  const { paymentOverrides, setPaymentOverrides, paymentOverrideReasons, setPaymentOverrideReasons, editingOverride, setEditingOverride } = overrides
  const rows = expanded ? detail.detail.filter(d => d.teacher_ci === teacher.teacher_ci) : []

  return (
    <TableBody>
      {/* One row per teacher: the subjects open under it. */}
      <TableRow className="bg-muted/40 hover:bg-muted/40">
        <TableCell className="whitespace-normal">
          <div className="flex items-center gap-3">
            {isBillingPublished && (
              <Checkbox
                className={CHECKBOX_HIT_AREA}
                checked={selectedTeachers.has(teacher.teacher_ci)}
                onCheckedChange={() => toggleTeacherSelection(teacher.teacher_ci)}
                aria-label={`Seleccionar ${teacher.teacher_name}`}
              />
            )}
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={`Ver materias de ${teacher.teacher_name}`}
              onClick={onToggleExpanded}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight aria-hidden="true" className={cn('size-4 transition-transform', expanded && 'rotate-90')} />
            </button>
            <div>
              <p className="font-medium text-foreground">{teacher.teacher_name}</p>
              <p className="text-xs tabular-nums text-muted-foreground">CI: {teacher.teacher_ci} · {teacher.designation_count} materia(s)</p>
              {!teacher.has_biometric && <StatusBadge tone="warning" className="mt-1 md:hidden">Sin Bio</StatusBadge>}
            </div>
          </div>
        </TableCell>
        <TableCell className="hidden md:table-cell">
          {!teacher.has_biometric && <StatusBadge tone="warning">Sin Bio</StatusBadge>}
        </TableCell>
        <HoursCell payable={teacher.total_payable_hours} base={teacher.total_base_hours} absent={teacher.total_absent_hours} />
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

      {rows.map(d => (
        <TableRow key={`${d.subject}-${d.group_code}`}>
          <TableCell className="max-w-[260px] pl-12 text-foreground md:truncate md:pl-16">
            {d.subject}
            <span className="mt-1 block text-xs text-muted-foreground md:hidden">{d.group_code} · {d.semester}</span>
          </TableCell>
          <TableCell className="hidden md:table-cell">
            <div className="flex items-center gap-2">
              <Badge variant="outline">{d.group_code}</Badge>
              <span className="text-muted-foreground">{d.semester}</span>
            </div>
          </TableCell>
          <HoursCell payable={d.payable_hours} base={d.base_monthly_hours} absent={d.absent_hours} />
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
