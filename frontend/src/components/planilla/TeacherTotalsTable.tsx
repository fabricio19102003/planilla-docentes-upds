import { ArrowDown, ArrowUp, ChevronsUpDown, Search } from 'lucide-react'
import { useState } from 'react'
import { EmptyState } from '@/components/shared/EmptyState'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TableCard } from '@/components/shared/TableCard'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { pageOf } from '@/lib/paging'
import { cn } from '@/lib/utils'
import { DEFAULT_TEACHER_SORT, nextTeacherSort, sortTeachers, teacherRowsTotal, type TeacherSort, type TeacherSortKey } from '@/lib/planillaTeacherRows'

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
  /** The sticky action bar of the planilla is on screen, so the table header sticks under it. */
  actionBarVisible?: boolean
}

const PER_PAGE = 25
const money = (value: number) => value.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// The header stays under the top bar (h-14), and under the action bar when there is one, while the detail scrolls;
// the opaque background hides the rows below it. Only from `md`: on a phone the table scrolls sideways in its card.
const stickyHead = (actionBarVisible: boolean) =>
  `md:sticky ${actionBarVisible ? 'md:top-[6.75rem]' : 'md:top-14'} md:z-10 bg-card shadow-[inset_0_-1px_0_var(--color-border)]`

function SortableHead({ label, sortKey, sort, onSort, sticky, className }: { label: string; sortKey: TeacherSortKey; sort: TeacherSort; onSort: (key: TeacherSortKey) => void; sticky: string; className?: string }) {
  const active = sort.key === sortKey
  const Icon = !active ? ChevronsUpDown : sort.direction === 'asc' ? ArrowUp : ArrowDown
  return (
    <TableHead className={cn(sticky, className)} aria-sort={!active ? 'none' : sort.direction === 'asc' ? 'ascending' : 'descending'}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {label}
        <Icon aria-hidden="true" className="size-3.5" />
      </button>
    </TableHead>
  )
}

export function TeacherTotalsTable({ detail, visibleTeacherTotals, allVisibleTeachersSelected, searchTerm, isBillingPublished, billing, overrides, actionBarVisible = false }: TeacherTotalsTableProps) {
  const sticky = stickyHead(actionBarVisible)
  const { selectedTeachers, toggleTeacherSelection } = billing
  const toggleAllVisibleTeachers = () => billing.toggleAllVisibleTeachers(visibleTeacherTotals, allVisibleTeachersSelected)
  const [sort, setSort] = useState<TeacherSort>(DEFAULT_TEACHER_SORT)
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())

  const ordered = sortTeachers(visibleTeacherTotals, sort)
  const current = pageOf(ordered, page, PER_PAGE)
  // The teachers can change under the table (a new read of the detail): the page goes back to the last valid one and the
  // rows opened for a teacher that is no longer in the planilla are dropped; everything else is kept.
  if (current.page !== page) setPage(current.page)
  const gone = [...expanded].filter((teacherCi) => !detail.teacher_totals.some((teacher) => teacher.teacher_ci === teacherCi))
  if (gone.length > 0) setExpanded((previous) => new Set([...previous].filter((teacherCi) => !gone.includes(teacherCi))))
  const total = teacherRowsTotal(ordered)
  const pageExpanded = current.items.length > 0 && current.items.every((teacher) => expanded.has(teacher.teacher_ci))

  const toggleExpanded = (teacherCi: string) => setExpanded((previous) => {
    const next = new Set(previous)
    if (next.has(teacherCi)) next.delete(teacherCi)
    else next.add(teacherCi)
    return next
  })
  const togglePage = () => setExpanded((previous) => {
    const next = new Set(previous)
    current.items.forEach((teacher) => (pageExpanded ? next.delete(teacher.teacher_ci) : next.add(teacher.teacher_ci)))
    return next
  })
  const changeSort = (key: TeacherSortKey) => { setSort((previous) => nextTeacherSort(previous, key)); setPage(1) }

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
          // The header follows the page on wide screens; on a phone the table scrolls sideways inside the card.
          className="overflow-visible"
          tableContainerClassName="md:overflow-visible"
          toolbar={(
            <>
              {isBillingPublished && (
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
              )}
              <Button type="button" variant="outline" size="sm" onClick={togglePage}>
                {pageExpanded ? 'Plegar materias' : 'Ver todas las materias'}
              </Button>
            </>
          )}
          footer={current.totalPages > 1 ? <PaginationFooter page={current.page} totalPages={current.totalPages} onPageChange={setPage} label="Páginas del detalle por docente" /> : undefined}
        >
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <SortableHead label="Docente / Materia" sortKey="name" sort={sort} onSort={changeSort} sticky={sticky} />
              <TableHead className={cn(sticky, 'hidden md:table-cell')}>Grupo · Sem.</TableHead>
              <SortableHead label="Horas a pagar" sortKey="hours" sort={sort} onSort={changeSort} sticky={sticky} className="text-right" />
              <SortableHead label="Monto (Bs)" sortKey="amount" sort={sort} onSort={changeSort} sticky={sticky} className="text-right" />
            </TableRow>
          </TableHeader>
          {current.items.map(teacher => (
            <TeacherPaymentGroup
              key={teacher.teacher_ci}
              teacher={teacher}
              detail={detail}
              isBillingPublished={isBillingPublished}
              selectedTeachers={selectedTeachers}
              toggleTeacherSelection={toggleTeacherSelection}
              overrides={overrides}
              expanded={expanded.has(teacher.teacher_ci)}
              onToggleExpanded={() => toggleExpanded(teacher.teacher_ci)}
            />
          ))}
          <TableFooter>
            <TableRow>
              <TableCell className="font-semibold text-foreground">Total · {total.teachers} {total.teachers === 1 ? 'docente' : 'docentes'}</TableCell>
              <TableCell className="hidden md:table-cell" />
              <TableCell className="text-right font-semibold tabular-nums text-foreground">{total.hours}h</TableCell>
              <TableCell className="text-right font-semibold tabular-nums text-foreground">Bs {money(total.net)}</TableCell>
            </TableRow>
          </TableFooter>
        </TableCard>
      )}
    </>
  )
}
