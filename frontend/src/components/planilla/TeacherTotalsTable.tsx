import { Search } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TableCard } from '@/components/shared/TableCard'
import { Checkbox } from '@/components/ui/checkbox'
import { TableHead, TableHeader, TableRow } from '@/components/ui/table'

import { TeacherPaymentGroup } from './TeacherPaymentGroup'
import type { PlanillaDetail, TeacherTotal } from './planilla-types'
import type { BillingDelivery } from './useBillingDelivery'
import type { PaymentOverrides } from './usePaymentOverrides'

interface TeacherTotalsTableProps {
  detail: PlanillaDetail
  visibleTeacherTotals: TeacherTotal[]
  allVisibleTeachersSelected: boolean
  searchTerm: string
  isBillingPublished: boolean
  billing: BillingDelivery
  overrides: PaymentOverrides
}

export function TeacherTotalsTable({ detail, visibleTeacherTotals, allVisibleTeachersSelected, searchTerm, isBillingPublished, billing, overrides }: TeacherTotalsTableProps) {
  const { selectedTeachers, toggleTeacherSelection } = billing
  const toggleAllVisibleTeachers = () => billing.toggleAllVisibleTeachers(visibleTeacherTotals, allVisibleTeachersSelected)

  return (
    <>
      {visibleTeacherTotals.length === 0 ? (
        <EmptyState illustration="empty-search"
          icon={Search}
          title="Sin docentes para mostrar"
          description={searchTerm ? 'Ningún docente coincide con la búsqueda.' : 'La planilla no tiene docentes.'}
        />
      ) : (
        <TableCard
          toolbar={isBillingPublished ? (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                <Checkbox
                  checked={allVisibleTeachersSelected}
                  onCheckedChange={toggleAllVisibleTeachers}
                  disabled={visibleTeacherTotals.length === 0}
                />
                Seleccionar todos
              </label>
              <StatusBadge tone="primary" className="tabular-nums">{selectedTeachers.size} seleccionado(s)</StatusBadge>
            </>
          ) : undefined}
        >
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Docente / Materia</TableHead>
              <TableHead>Grupo</TableHead>
              <TableHead>Sem.</TableHead>
              <TableHead className="text-right">Hrs base</TableHead>
              <TableHead className="text-right">Ausencias</TableHead>
              <TableHead className="text-right">Hrs a pagar</TableHead>
              <TableHead className="text-right">Monto (Bs)</TableHead>
            </TableRow>
          </TableHeader>
          {visibleTeacherTotals.map(teacher => (
            <TeacherPaymentGroup
              key={teacher.teacher_ci}
              teacher={teacher}
              detail={detail}
              isBillingPublished={isBillingPublished}
              selectedTeachers={selectedTeachers}
              toggleTeacherSelection={toggleTeacherSelection}
              overrides={overrides}
            />
          ))}
        </TableCard>
      )}
    </>
  )
}
