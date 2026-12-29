import { ArrowRightLeft } from 'lucide-react'
import { useState } from 'react'

import { useChangeList } from '@/api/hooks/useEnrollmentChanges'
import { useStaff } from '@/api/hooks/useReenrollment'
import { AssigneeAvatar } from '@/components/reenrollment/TicketParts'
import { EmptyState } from '@/components/shared/EmptyState'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableCard } from '@/components/shared/TableCard'
import { ViewSwitch } from '@/components/shared/ViewSwitch'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useStoredView } from '@/hooks/use-stored-view'
import { CHANGE_KIND_LABELS, CHANGE_STATUS, changeLines, emptyChangeFilters, type ChangeFilters } from '@/lib/enrollmentChangeStaff'
import { assigneeLabel } from '@/lib/reenrollmentBoard'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

import { ChangeBoard, ChangeKindBadge } from './ChangeBoard'

const ALL = 'all'
const VIEW_STORAGE_KEY = 'reenrollment-changes-view'
const STATUS_ITEMS = [{ value: ALL, label: 'Todos' }, ...Object.entries(CHANGE_STATUS).map(([value, { label }]) => ({ value, label }))]
const KIND_ITEMS = [{ value: ALL, label: 'Todos' }, ...Object.entries(CHANGE_KIND_LABELS).map(([value, label]) => ({ value, label }))]
const CANCELLED_ITEMS = [{ value: 'hide', label: 'Ocultar' }, { value: 'show', label: 'Mostrar' }]
const HEADINGS = ['Estudiante', 'Tipo', 'Cambio', 'Estado', 'Responsable', 'Pedido el']

export function FilterSelect({ id, label, value, items, onChange }: {
  id: string; label: string; value: string; items: { value: string; label: string }[]; onChange: (value: string) => void
}) {
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || ALL} items={items} onValueChange={(next) => onChange(!next || next === ALL ? '' : next)}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectPopup>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
      </Select>
    </div>
  )
}

/** The «Cambios» tab: the changes of the completed requests of a window, as a board or a table. */
export function ChangesPanel({ windowId, onOpen }: { windowId: number; onOpen: (id: number, reject?: boolean) => void }) {
  const [view, chooseView] = useStoredView(VIEW_STORAGE_KEY)
  const board = view === 'board'
  const [filters, setFilters] = useState<ChangeFilters>(emptyChangeFilters)
  const [showCancelled, setShowCancelled] = useState(false)
  const search = useDebouncedValue(filters.search, 250)
  const list = useChangeList(windowId, { ...filters, search }, !board)
  const staff = useStaff()
  const update = (patch: Partial<ChangeFilters>) => setFilters((current) => ({ ...current, page: 1, ...patch }))
  const assigneeItems = [
    { value: ALL, label: 'Todos' }, { value: 'me', label: 'Mis cambios' }, { value: 'none', label: 'Sin asignar' },
    ...(staff.data ?? []).map((member) => ({ value: String(member.id), label: member.full_name })),
  ]
  const page = list.data
  const pages = page ? Math.max(1, Math.ceil(page.total / page.page_size)) : 1

  return (
    <div className="space-y-3">
      <div className="flex justify-end"><ViewSwitch label="Vista de cambios" view={view} onChange={chooseView} /></div>
      <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-4" role="search" aria-label="Filtros de cambios">
        {board
          ? <FilterSelect id="change-cancelled" label="Cancelados" value={showCancelled ? 'show' : 'hide'} items={CANCELLED_ITEMS} onChange={(value) => setShowCancelled(value === 'show')} />
          : <FilterSelect id="change-status" label="Estado" value={filters.status} items={STATUS_ITEMS} onChange={(value) => update({ status: value as ChangeFilters['status'] })} />}
        <FilterSelect id="change-kind" label="Tipo" value={filters.kind} items={KIND_ITEMS} onChange={(value) => update({ kind: value as ChangeFilters['kind'] })} />
        <FilterSelect id="change-assignee-filter" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
        <div>
          <Label htmlFor="change-search">Estudiante</Label>
          <Input id="change-search" type="search" value={filters.search} placeholder="Nombre o documento" onChange={(event) => update({ search: event.target.value })} />
        </div>
      </div>
      {board && <ChangeBoard windowId={windowId} filters={{ ...filters, search }} showCancelled={showCancelled} onOpen={onOpen} />}
      {!board && list.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(list.error, 'No se pudieron cargar los cambios.')}</AlertTitle></Alert>}
      {board ? null : page && page.items.length === 0 ? (
        <EmptyState icon={ArrowRightLeft} title="No hay cambios con estos filtros" description="Aparecen cuando un estudiante con su rematrícula realizada pide un cambio, o cuando Registro lo crea." />
      ) : (
        <TableCard
          tableClassName="min-w-[860px]"
          footer={page && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-sm text-muted-foreground">{page.total} cambio(s)</span>
              {pages > 1 && <PaginationFooter page={filters.page} totalPages={pages} onPageChange={(next) => update({ page: next })} label="Paginación de cambios" />}
            </div>
          )}
        >
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">{HEADINGS.map((heading) => <TableHead key={heading} className="px-4">{heading}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {!page && !list.isError && <TableRow><TableCell colSpan={HEADINGS.length} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando cambios…</TableCell></TableRow>}
            {page?.items.map((change) => (
              <TableRow key={change.id} className="cursor-pointer" onClick={() => onOpen(change.id)}>
                <TableCell className="px-4 py-3">
                  <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                    aria-label={`Abrir el cambio de ${change.student.full_name}`} onClick={(event) => { event.stopPropagation(); onOpen(change.id) }}>
                    {change.student.full_name}
                  </button>
                  <p className="text-xs text-muted-foreground">{change.student.document_number}</p>
                </TableCell>
                <TableCell className="px-4 py-3"><ChangeKindBadge kind={change.kind} /></TableCell>
                <TableCell className="px-4 py-3 whitespace-normal">{changeLines(change).join(' · ')}</TableCell>
                <TableCell className="px-4 py-3"><Badge variant={CHANGE_STATUS[change.status].variant}>{CHANGE_STATUS[change.status].label}</Badge></TableCell>
                <TableCell className="px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-sm"><AssigneeAvatar assignee={change.assignee} />{assigneeLabel(change.assignee)}</span>
                </TableCell>
                <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(change.created_at)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableCard>
      )}
    </div>
  )
}
