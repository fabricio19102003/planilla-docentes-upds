import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownUp, ChevronDown, FileUp, GraduationCap, KeyRound } from 'lucide-react'

import { useStudents } from '@/api/hooks/useAcademicRecords'
import { useIssueTemporaryPasswords } from '@/api/hooks/useReenrollment'
import { DisabledReason } from '@/components/shared/DisabledReason'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { SortButton } from '@/components/shared/SortButton'
import { STICKY_HEAD, TicketsTable, TicketsViewport, VIEWPORT_PAGE } from '@/components/reenrollment/TicketsViewport'
import { CredentialsDialog } from '@/components/students/CredentialsDialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Menu, MenuItem, MenuPopup, MenuTrigger } from '@/components/ui/menu'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import {
  DEFAULT_STUDENT_SORT,
  LEGACY_ENROLLMENT_STATUSES,
  STUDENT_PAGE_SIZE,
  keyGenerationBlockReason,
  type NationalityFilter,
  type StudentFilters,
  type StudentSort,
} from '@/lib/academicRecordsState'
import { accountStatus, requestStatus } from '@/lib/reenrollmentState'
import { ariaSortOf, effectiveSortOf, nextSortOf } from '@/lib/tableSort'
import type { TemporaryCredential } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const ALL = 'all'
const STATUS_ITEMS = [{ value: ALL, label: 'Todos' }, ...LEGACY_ENROLLMENT_STATUSES.map((status) => ({ value: status, label: status }))]
const NATIONALITY_ITEMS: { value: NationalityFilter; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'national', label: 'Bolivianos' },
  { value: 'foreign', label: 'Extranjeros' },
]

// Columns the server sorts by (the key is the `sort` query value); «Portal» and «Rematrícula» are read, not sorted.
const COLUMNS: { label: string; sort?: StudentSort; className?: string }[] = [
  { label: 'Estudiante', sort: 'name' },
  { label: 'Nacionalidad', sort: 'nationality' },
  { label: 'Estado', sort: 'status' },
  { label: 'Portal' },
  { label: 'Rematrícula' },
  { label: 'Último período', sort: 'last_term' },
  { label: 'Materias cursadas', sort: 'records', className: 'text-right' },
]

const SORT_ITEMS = COLUMNS.flatMap((column) => (column.sort ? [{ value: column.sort, label: column.label }] : []))

export function StudentsPage() {
  const [filters, setFilters] = useState<StudentFilters>({ search: '', status: '', nationality: 'all', page: 1 })
  const students = useStudents(filters)
  const total = students.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / STUDENT_PAGE_SIZE))
  const update = (patch: Partial<StudentFilters>) => setFilters((current) => ({ ...current, page: 1, ...patch }))
  // A heading sorts the list on the server and goes back to the first page.
  const sortBy = (column: StudentSort) => setFilters((current) => ({ ...current, ...nextSortOf(current, column, DEFAULT_STUDENT_SORT), page: 1 }))
  const sortDir = (column: StudentSort) => (effectiveSortOf(filters, DEFAULT_STUDENT_SORT).sort === column ? effectiveSortOf(filters, DEFAULT_STUDENT_SORT).dir : null)
  const hasFilters = Boolean(filters.search.trim() || filters.status || filters.nationality !== 'all')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [credentials, setCredentials] = useState<TemporaryCredential[]>([])
  const issue = useIssueTemporaryPasswords()
  const pageIds = students.data?.items.map((student) => student.id) ?? []
  const pageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const toggle = (ids: number[], on: boolean) => setSelected((current) => {
    const next = new Set(current)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })

  const generateKeys = () => issue.mutate([...selected], { onSuccess: (issued) => { setCredentials(issued); setSelected(new Set()) } })
  const keysLabel = selected.size === 0 ? 'Generar claves temporales' : `Generar claves temporales (${selected.size})`
  const keysReason = keyGenerationBlockReason(selected.size)

  // The list scrolls inside its own card from `lg`, under a heading that stays put; on a phone the page scrolls as before.
  return (
    <div className={cn('space-y-5', VIEWPORT_PAGE, 'lg:gap-3 short:gap-3')}>
      <PageHeader
        className="lg:mb-0 short:[&>div:first-child>p]:hidden"
        title="Estudiantes"
        description="Datos personales e historial académico importados del sistema académico."
        actions={(
          <>
            {/* On a phone the two buttons stacked took 90 px before the filters: one menu holds both. */}
            <Menu>
              <MenuTrigger render={<Button variant="outline" className="md:hidden" />}>Acciones<ChevronDown aria-hidden="true" /></MenuTrigger>
              <MenuPopup align="end" className="min-w-64">
                <MenuItem
                  disabled={selected.size === 0 || selected.size > 100 || issue.isPending}
                  onClick={generateKeys}
                ><KeyRound aria-hidden="true" />{keysLabel}</MenuItem>
                <MenuItem render={<Link to="/academic-history-import" />}><FileUp aria-hidden="true" />Importar historial</MenuItem>
                {keysReason && <p className="px-2 pb-1.5 pt-0.5 text-xs text-muted-foreground">{keysReason}</p>}
              </MenuPopup>
            </Menu>
            <Button
              className="max-md:hidden"
              disabled={selected.size === 0 || selected.size > 100 || issue.isPending}
              aria-describedby={keyGenerationBlockReason(selected.size) ? 'keys-block-reason' : undefined}
              onClick={generateKeys}
            >
              <KeyRound aria-hidden="true" />
              {keysLabel}
            </Button>
            <Button variant="outline" className="max-md:hidden" render={<Link to="/academic-history-import" />}><FileUp aria-hidden="true" />Importar historial</Button>
            <DisabledReason id="keys-block-reason" className="basis-full max-md:hidden sm:justify-end">{keyGenerationBlockReason(selected.size)}</DisabledReason>
          </>
        )}
      />
      {selected.size > 100 && (
        <Alert variant="warning" role="status"><AlertTitle>Puedes generar hasta 100 claves por vez; quita {selected.size - 100} de la selección.</AlertTitle></Alert>
      )}
      {issue.isError && (
        <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(issue.error, 'No se pudieron generar las claves.')}</AlertTitle></Alert>
      )}
      <CredentialsDialog credentials={credentials} onClose={() => setCredentials([])} />

      <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4 lg:p-3" role="search">
        <div className="sm:col-span-2">
          <Label htmlFor="students-search">Buscar por nombre o documento</Label>
          <Input id="students-search" type="search" value={filters.search} onChange={(event) => update({ search: event.target.value })} placeholder="Ej: Paiva o I-11626046" />
        </div>
        <div>
          <Label htmlFor="students-status">Estado de inscripción</Label>
          <Select value={filters.status || ALL} items={STATUS_ITEMS} onValueChange={(value) => update({ status: !value || value === ALL ? '' : value })}>
            <SelectTrigger id="students-status"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {STATUS_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
        <div>
          <Label htmlFor="students-nationality">Nacionalidad</Label>
          <Select value={filters.nationality} items={NATIONALITY_ITEMS} onValueChange={(value) => update({ nationality: (value ?? 'all') as NationalityFilter })}>
            <SelectTrigger id="students-nationality"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {NATIONALITY_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </div>
      </div>
      {selected.size > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-foreground">
          <Badge variant="info">{selected.size === 1 ? '1 seleccionado' : `${selected.size} seleccionados`}</Badge>
          <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>Limpiar</Button>
        </p>
      )}

      {students.isError && (
        <Alert variant="error" role="alert">
          <AlertTitle>No se pudieron cargar los estudiantes.</AlertTitle>
          <AlertDescription><Button size="sm" variant="outline" onClick={() => void students.refetch()}>Reintentar</Button></AlertDescription>
        </Alert>
      )}

      {!students.isLoading && !students.isError && total === 0 ? (
        <EmptyState illustration="empty-search"
          icon={GraduationCap}
          title={hasFilters ? 'Ningún estudiante coincide con estos filtros' : 'Todavía no hay estudiantes'}
          description={hasFilters ? 'Prueba con otro nombre, documento o filtro.' : 'Importa el CSV de una gestión desde el sistema académico.'}
        />
      ) : (
        <TicketsViewport
          label="Estudiantes"
          footer={(
            <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>{total} estudiante(s) · página {filters.page} de {pages}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>Anterior</Button>
                <Button size="sm" variant="outline" disabled={filters.page >= pages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>Siguiente</Button>
              </div>
            </div>
          )}
        >
          {/* A phone gets a two-line row per student instead of a 820 px table that cuts its columns. */}
          <ul aria-label="Estudiantes" className="divide-y md:hidden">
            <li className="flex items-center gap-3 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              <Checkbox aria-label="Seleccionar la página" checked={pageSelected} disabled={pageIds.length === 0} onCheckedChange={(on) => toggle(pageIds, Boolean(on))} />
              <span className="min-w-0 flex-1 truncate" aria-hidden="true">Página</span>
              {/* The table headings sort on a desktop; here one selector and one button do the same. */}
              <Select value={effectiveSortOf(filters, DEFAULT_STUDENT_SORT).sort} items={SORT_ITEMS} onValueChange={(value) => value && sortBy(value as StudentSort)}>
                <SelectTrigger aria-label="Ordenar por" className="w-36"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {SORT_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
              <Button size="icon" variant="outline" aria-label="Invertir el orden" onClick={() => sortBy(effectiveSortOf(filters, DEFAULT_STUDENT_SORT).sort)}><ArrowDownUp aria-hidden="true" /></Button>
            </li>
            {students.isLoading && <li role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">Cargando estudiantes…</li>}
            {students.data?.items.map((student) => (
              <li key={student.id} data-state={selected.has(student.id) ? 'selected' : undefined} className="flex items-start gap-3 px-3 py-2.5 data-[state=selected]:bg-muted/50">
                <Checkbox className="mt-0.5" aria-label={`Seleccionar a ${student.full_name}`} checked={selected.has(student.id)} onCheckedChange={(on) => toggle([student.id], Boolean(on))} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2">
                    <Link to={`/students/${student.id}`} className="min-w-0 truncate text-sm font-medium text-foreground underline-offset-4 hover:underline">{student.full_name}</Link>
                    {student.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{`${student.document_number} · ${student.legacy_enrollment_status ?? '—'} · ${student.last_term ?? '—'}`}</p>
                </div>
              </li>
            ))}
          </ul>
          <TicketsTable className="min-w-[820px] max-md:hidden">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className={cn('w-10 px-3', STICKY_HEAD)}>
                  <Checkbox aria-label="Seleccionar la página" checked={pageSelected} onCheckedChange={(on) => toggle(pageIds, Boolean(on))} />
                </TableHead>
                {COLUMNS.map((column) => (
                  <TableHead key={column.label} aria-sort={column.sort ? ariaSortOf(filters, column.sort, DEFAULT_STUDENT_SORT) : undefined} className={cn('px-3', column.className, STICKY_HEAD)}>
                    {column.sort ? <SortButton label={column.label} dir={sortDir(column.sort)} onClick={() => sortBy(column.sort!)} /> : column.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {students.isLoading && (
                <TableRow><TableCell colSpan={8} role="status" className="px-3 py-10 text-center text-muted-foreground">Cargando estudiantes…</TableCell></TableRow>
              )}
              {students.data?.items.map((student) => {
                const portal = accountStatus(student.account ?? null)
                const request = student.reenrollment ? requestStatus(student.reenrollment.status) : null
                return (
                  <TableRow key={student.id} data-state={selected.has(student.id) ? 'selected' : undefined}>
                    <TableCell className="px-3 py-3">
                      <Checkbox
                        aria-label={`Seleccionar a ${student.full_name}`}
                        checked={selected.has(student.id)}
                        onCheckedChange={(on) => toggle([student.id], Boolean(on))}
                      />
                    </TableCell>
                    <TableCell className="px-3 py-3">
                      <Link to={`/students/${student.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">{student.full_name}</Link>
                      <p className="text-xs text-muted-foreground">{student.document_number}</p>
                    </TableCell>
                    <TableCell className="px-3 py-3">
                      {student.nationality ?? '—'}
                      {student.is_foreign && <p className="mt-0.5"><Badge variant="warning" size="sm">Extranjero</Badge></p>}
                    </TableCell>
                    <TableCell className="px-3 py-3">{student.legacy_enrollment_status ?? '—'}</TableCell>
                    <TableCell className="px-3 py-3"><Badge variant={portal.variant} size="sm">{portal.label}</Badge></TableCell>
                    <TableCell className="px-3 py-3">
                      {request && student.reenrollment
                        ? <><Badge variant={request.variant} size="sm">{request.label}</Badge><p className="mt-0.5 text-xs text-muted-foreground">{student.reenrollment.term_code}</p></>
                        : <span className="text-xs text-muted-foreground">Sin solicitud</span>}
                    </TableCell>
                    <TableCell className="px-3 py-3">{student.last_term ?? '—'}</TableCell>
                    <TableCell className="px-3 py-3 text-right tabular-nums">{student.record_count}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TicketsTable>
        </TicketsViewport>
      )}
    </div>
  )
}
