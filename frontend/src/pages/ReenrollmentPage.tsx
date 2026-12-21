import { CalendarPlus, ChevronDown, Download, Inbox as InboxIcon, LayoutGrid, Table as TableIcon } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useExportRequests, useInbox, useReenrollmentWindows, useSaveWindow, useStaff, useWindowGroups, useWindowReadiness } from '@/api/hooks/useReenrollment'
import { ElectivesCard } from '@/components/reenrollment/ElectivesCard'
import { MetricsPanel } from '@/components/reenrollment/MetricsPanel'
import { PaymentCard } from '@/components/reenrollment/PaymentCard'
import { RequestBoard } from '@/components/reenrollment/RequestBoard'
import { RequestSheet } from '@/components/reenrollment/RequestSheet'
import { STICKY_HEAD, TicketsTable, TicketsViewport, VIEWPORT_PAGE, VIEWPORT_TAB } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { formatDateInBolivia, formatShortDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import {
  INBOX_PAGE_SIZE,
  electiveSlotLabel,
  groupFilterItems,
  paymentBadge,
  planReviewBadge,
  requestStatus,
  windowState,
  type InboxFilters,
  type ReenrollmentWindow,
  withInboxFilter,
  type RequestStatusValue,
} from '@/lib/reenrollmentState'
import { VIEW_STORAGE_KEY, assigneeLabel, parseView, type InboxView } from '@/lib/reenrollmentBoard'
import { inboxRegularizadoBadge } from '@/lib/migrationDocumentsState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const STATUS_ITEMS = [
  { value: ALL, label: 'Todos' },
  { value: 'pendiente', label: 'Pendientes' },
  { value: 'observada', label: 'Observadas' },
  { value: 'realizada', label: 'Realizadas' },
  { value: 'anulada', label: 'Anuladas' },
]
const SEMESTER_ITEMS = [
  { value: ALL, label: 'Todos' },
  ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `Semestre ${i + 1}` })),
]
const FOREIGN_ITEMS = [
  { value: 'all', label: 'Todas' },
  { value: 'national', label: 'Bolivianos' },
  { value: 'foreign', label: 'Extranjeros' },
]
const TABLE_HEADINGS = ['Estudiante', 'Semestre', 'Grupo', 'Recursado', 'Beca', 'Estado', 'Pago', 'Responsable', 'Enviada']
const EMPTY_FORM = { id: undefined as number | undefined, term_code: '', starts_on: '', ends_on: '' }

function WindowForm({ initial, onDone }: { initial: typeof EMPTY_FORM; onDone: () => void }) {
  const [form, setForm] = useState(initial)
  const save = useSaveWindow()
  return (
    <form
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-4"
      onSubmit={(event) => { event.preventDefault(); save.mutate(form, { onSuccess: onDone }) }}
    >
      <div>
        <Label htmlFor="window-term">Período a rematricular</Label>
        <Input id="window-term" value={form.term_code} disabled={form.id !== undefined} placeholder="I/2027"
          onChange={(event) => setForm((f) => ({ ...f, term_code: event.target.value.toUpperCase() }))} />
      </div>
      <div>
        <Label htmlFor="window-start">Desde</Label>
        <Input id="window-start" type="date" value={form.starts_on} onChange={(event) => setForm((f) => ({ ...f, starts_on: event.target.value }))} />
      </div>
      <div>
        <Label htmlFor="window-end">Hasta</Label>
        <Input id="window-end" type="date" value={form.ends_on} onChange={(event) => setForm((f) => ({ ...f, ends_on: event.target.value }))} />
      </div>
      <div className="flex items-end gap-2">
        <Button type="submit" disabled={save.isPending || !form.term_code || !form.starts_on || !form.ends_on}>Guardar</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
      {save.isError && (
        <Alert variant="error" role="alert" className="sm:col-span-4"><AlertTitle>{apiErrorMessage(save.error, 'No se pudo guardar la ventana.')}</AlertTitle></Alert>
      )}
    </form>
  )
}

/** Windows of the re-enrollment: a one-line summary of the one in use, and the list to switch or edit when opened. */
function WindowsCard({ windows, selectedId, onSelect }: {
  windows: ReenrollmentWindow[]; selectedId: number | undefined; onSelect: (id: number) => void
}) {
  const [editing, setEditing] = useState<typeof EMPTY_FORM | null>(null)
  const [open, setOpen] = useState(false)
  const today = getTodayInBolivia()
  const selected = windows.find((window) => window.id === selectedId)
  const selectedState = selected ? windowState(selected, today) : null
  const edit = (form: typeof EMPTY_FORM) => { setOpen(true); setEditing(form) }
  return (
    <Card>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 p-4 short:py-2.5">
          <CollapsibleTrigger className="group/windows flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-info/40">
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none group-data-[panel-open]/windows:rotate-180" />
            <span className="min-w-0">
              <CardTitle className="text-base">Ventanas de rematrícula</CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-x-2">
                {selected && selectedState ? (
                  <>
                    <span className="font-medium text-foreground">{selected.term_code}</span>
                    <Badge variant={selectedState.variant} size="sm">{selectedState.label}</Badge>
                    <span>{formatDateInBolivia(selected.starts_on)} al {formatDateInBolivia(selected.ends_on)}</span>
                  </>
                ) : 'Todavía no abriste ninguna rematrícula.'}
              </CardDescription>
            </span>
          </CollapsibleTrigger>
          {!editing && <Button onClick={() => edit(EMPTY_FORM)}><CalendarPlus aria-hidden="true" />Nueva ventana</Button>}
        </CardHeader>
        <CollapsiblePanel>
          <CardContent className="space-y-3 p-4 pt-0">
            <p className="text-sm text-muted-foreground">Fuera de estas fechas el portal solo muestra el historial y el estado de la solicitud. Los grupos y cupos del período se cargan en Gestión académica.</p>
            {editing && <WindowForm key={editing.id ?? 'new'} initial={editing} onDone={() => setEditing(null)} />}
            {windows.length === 0 && !editing && <p className="text-sm text-muted-foreground">Todavía no abriste ninguna rematrícula.</p>}
            <ul className="divide-y rounded-lg border">
              {windows.map((window) => {
                const state = windowState(window, today)
                return (
                  <li key={window.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${window.id === selectedId ? 'bg-accent/40' : ''}`}>
                    <button type="button" className="text-left" onClick={() => onSelect(window.id)}>
                      <p className="flex items-center gap-2 font-medium text-foreground">{window.term_code} <Badge variant={state.variant} size="sm">{state.label}</Badge></p>
                      <p className="text-xs text-muted-foreground">
                        {formatDateInBolivia(window.starts_on)} al {formatDateInBolivia(window.ends_on)}
                        {window.requests && ` · ${window.requests.pendiente} pendiente(s) · ${window.requests.observada} observada(s) · ${window.requests.realizada} realizada(s) · ${window.requests.anulada} anulada(s)`}
                      </p>
                    </button>
                    <Button size="sm" variant="outline" onClick={() => edit({ id: window.id, term_code: window.term_code, starts_on: window.starts_on, ends_on: window.ends_on })}>
                      Cambiar fechas
                    </Button>
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </CollapsiblePanel>
      </Collapsible>
    </Card>
  )
}

/** The groups of the selected window's term that students cannot choose yet, and why. */
function ReadinessCard({ windowId }: { windowId: number }) {
  const readiness = useWindowReadiness(windowId)
  if (readiness.isError) return <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(readiness.error, 'No se pudo cargar el estado de los grupos.')}</AlertTitle></Alert>
  if (!readiness.data) return null
  const { term_code, ready_groups, not_ready, unassigned_electives } = readiness.data
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Grupos de {term_code} para el estudiante</CardTitle>
        <CardDescription>
          El estudiante solo ve grupos activos, con cupo definido y horario publicado. {ready_groups} grupo(s) listos
          {not_ready.length > 0 ? ` · ${not_ready.length} sin habilitar.` : '.'}
        </CardDescription>
      </CardHeader>
      {(not_ready.length > 0 || unassigned_electives.length > 0) && (
        <CardContent className="space-y-3">
          {unassigned_electives.length > 0 && (
            <ul className="divide-y rounded-lg border" aria-label="Electivas sin materia">
              {unassigned_electives.map((slot) => (
                <li key={slot.slot_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                  <span className="font-medium text-foreground">{electiveSlotLabel(slot)}</span>
                  <Badge variant="warning" size="sm">Sin materia asignada</Badge>
                </li>
              ))}
            </ul>
          )}
          {not_ready.length > 0 && <ul className="divide-y rounded-lg border" aria-label="Grupos sin habilitar">
            {not_ready.map((group) => (
              <li key={group.group_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                <span className="font-medium text-foreground">{group.code} · Semestre {group.semester} · {group.shift}</span>
                <span className="flex flex-wrap gap-1">
                  {group.reasons.map((reason) => <Badge key={reason} variant="warning" size="sm">{reason}</Badge>)}
                </span>
              </li>
            ))}
          </ul>}
        </CardContent>
      )}
    </Card>
  )
}

function readStoredView(): InboxView {
  try { return parseView(window.localStorage.getItem(VIEW_STORAGE_KEY)) } catch { return 'board' }
}

function storeView(view: InboxView) {
  try { window.localStorage.setItem(VIEW_STORAGE_KEY, view) } catch { /* the choice just is not remembered */ }
}

export function ReenrollmentPage() {
  const { user } = useAuth()
  const staff = useStaff()
  const [view, setView] = useState<InboxView>(readStoredView)
  const windows = useReenrollmentWindows()
  const [windowId, setWindowId] = useState<number | undefined>()
  const [filters, setFilters] = useState<InboxFilters>({ status: 'pendiente', semester: '', search: '', foreign: 'all', page: 1, assignee: '', group: '' })
  const [tab, setTab] = useState<'requests' | 'setup'>('requests')
  const [openRequest, setOpenRequest] = useState<{ id: number; observe: boolean } | null>(null)
  // The top-bar search opens a request with ?request=<id>; a new id in the link opens that request's sheet.
  const [searchParams, setSearchParams] = useSearchParams()
  const requestParam = Number(searchParams.get('request')) || null
  const [seenRequestParam, setSeenRequestParam] = useState<number | null>(null)
  if (requestParam !== seenRequestParam) {
    setSeenRequestParam(requestParam)
    if (requestParam) setOpenRequest({ id: requestParam, observe: false })
  }
  const closeRequest = () => {
    setOpenRequest(null)
    if (searchParams.has('request')) setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('request'); return next }, { replace: true })
  }
  const list = windows.data ?? []
  const activeId = windowId ?? (list.find((w) => w.is_open) ?? list[0])?.id
  const activeWindow = list.find((w) => w.id === activeId)
  const windowGroups = useWindowGroups(activeId)
  const groupItems = groupFilterItems(windowGroups.data, filters.semester)
  const inbox = useInbox(activeId, filters, view === 'table')
  const exportRequests = useExportRequests()
  // A group belongs to one window: switching windows drops the group filter.
  const selectWindow = (id: number) => {
    setWindowId(id)
    setFilters((current) => ({ ...current, page: 1, group: '' }))
  }
  // A semester narrows the group list: changing it clears a group of another semester.
  const update = (patch: Partial<InboxFilters>) => setFilters((current) => withInboxFilter(current, patch, windowGroups.data))
  const assigneeItems = [
    { value: ALL, label: 'Todos' },
    { value: 'me', label: `Mis solicitudes${user ? ` (${user.full_name})` : ''}` },
    { value: 'none', label: 'Sin asignar' },
    ...(staff.data?.filter((member) => member.id !== user?.id).map((member) => ({ value: String(member.id), label: member.full_name })) ?? []),
  ]
  const total = inbox.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / INBOX_PAGE_SIZE))

  // The tickets list scrolls inside its own container while the rest of the page stays in place.
  const fixedList = activeId !== undefined && tab === 'requests'
  return (
    <div className={cn('space-y-5', fixedList && VIEWPORT_PAGE)}>
      <PageHeader className={cn(fixedList && 'lg:mb-0 short:[&_p]:hidden')} title="Rematrícula" description="Solicitudes enviadas desde el portal del estudiante. Registralas en el sistema académico y marcalas como realizadas, u observalas con un mensaje para el estudiante." />
      {windows.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudieron cargar las ventanas de rematrícula.</AlertTitle></Alert>}
      {windows.data && <WindowsCard windows={list} selectedId={activeId} onSelect={selectWindow} />}

      {activeId !== undefined && (
        <Tabs value={tab} onValueChange={(value) => setTab(value as 'requests' | 'setup')} className={cn(fixedList && 'lg:min-h-0 lg:flex-1')}>
          {/* The daily work (tickets) comes first; the period setup lives in its own tab. */}
          <TabsList>
            <TabsTrigger value="requests">Solicitudes</TabsTrigger>
            <TabsTrigger value="setup">Configuración del período</TabsTrigger>
          </TabsList>
          <TabsContent value="setup" className="space-y-5 pt-4">
            <ReadinessCard windowId={activeId} />
            <ElectivesCard windowId={activeId} />
            {activeWindow && <PaymentCard window={activeWindow} />}
          </TabsContent>
          <TabsContent value="requests" className={cn('space-y-5 pt-4', VIEWPORT_TAB)}>
          <MetricsPanel windowId={activeId} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-foreground">Solicitudes</h2>
            <div className="flex flex-wrap items-center gap-3">
              {exportRequests.isError && <p role="alert" className="text-sm text-destructive-foreground">No se pudo exportar las solicitudes.</p>}
              <Button variant="outline" size="sm" disabled={exportRequests.isPending} onClick={() => exportRequests.mutate({ windowId: activeId, filters: view === 'board' ? { ...filters, status: '' } : filters })}>
                <Download aria-hidden="true" />Exportar Excel
              </Button>
              <SegmentedControl aria-label="Vista de solicitudes">
                <SegmentedControlItem aria-pressed={view === 'board'} data-pressed={view === 'board' ? '' : undefined}
                  onClick={() => { setView('board'); storeView('board') }}><LayoutGrid aria-hidden="true" />Tablero</SegmentedControlItem>
                <SegmentedControlItem aria-pressed={view === 'table'} data-pressed={view === 'table' ? '' : undefined}
                  onClick={() => { setView('table'); storeView('table') }}><TableIcon aria-hidden="true" />Tabla</SegmentedControlItem>
              </SegmentedControl>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" role="search">
            {view === 'table' && <div>
              <Label htmlFor="inbox-status">Estado</Label>
              <Select value={filters.status || ALL} items={STATUS_ITEMS}
                onValueChange={(value) => update({ status: !value || value === ALL ? '' : (value as RequestStatusValue) })}>
                <SelectTrigger id="inbox-status"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {STATUS_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>}
            <div>
              <Label htmlFor="inbox-semester">Semestre</Label>
              <Select value={filters.semester || ALL} items={SEMESTER_ITEMS}
                onValueChange={(value) => update({ semester: !value || value === ALL ? '' : value })}>
                <SelectTrigger id="inbox-semester"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {SEMESTER_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div>
              <Label htmlFor="inbox-group">Grupo</Label>
              <Select value={filters.group || ALL} items={groupItems}
                onValueChange={(value) => update({ group: !value || value === ALL ? '' : value })}>
                <SelectTrigger id="inbox-group"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {groupItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div>
              <Label htmlFor="inbox-foreign">Nacionalidad</Label>
              <Select value={filters.foreign} items={FOREIGN_ITEMS}
                onValueChange={(value) => update({ foreign: (value ?? 'all') as InboxFilters['foreign'] })}>
                <SelectTrigger id="inbox-foreign"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {FOREIGN_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div>
              <Label htmlFor="inbox-assignee">Responsable</Label>
              <Select value={filters.assignee || ALL} items={assigneeItems}
                onValueChange={(value) => update({ assignee: !value || value === ALL ? '' : value })}>
                <SelectTrigger id="inbox-assignee"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {assigneeItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectPopup>
              </Select>
            </div>
            <div>
              <Label htmlFor="inbox-search">Buscar</Label>
              <Input id="inbox-search" type="search" value={filters.search} placeholder="Nombre o documento" onChange={(event) => update({ search: event.target.value })} />
            </div>
          </div>

          {view === 'board' && <RequestBoard windowId={activeId} filters={filters} onOpen={(id, observe = false) => setOpenRequest({ id, observe })} />}
          {view === 'table' && inbox.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(inbox.error, 'No se pudieron cargar las solicitudes.')}</AlertTitle></Alert>}
          {view === 'table' && (inbox.data && total === 0 ? (
            <EmptyState illustration="empty-inbox" icon={InboxIcon} title="No hay solicitudes con estos filtros" description="Las solicitudes aparecen acá apenas el estudiante las envía desde su portal." />
          ) : (
            <TicketsViewport
              label="Solicitudes de rematrícula"
              footer={(
                <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  <span>{total} solicitud(es) · página {filters.page} de {pages}</span>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>Anterior</Button>
                    <Button size="sm" variant="outline" disabled={filters.page >= pages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>Siguiente</Button>
                  </div>
                </div>
              )}
            >
              <TicketsTable className="min-w-[960px]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {TABLE_HEADINGS.map((heading) => <TableHead key={heading} className={cn('px-4', STICKY_HEAD)}>{heading}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!inbox.data && <TableRow><TableCell colSpan={9} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando solicitudes…</TableCell></TableRow>}
                  {inbox.data?.items.map((row) => {
                    const status = requestStatus(row.status)
                    const migration = inboxRegularizadoBadge(row.migration_regularizado)
                    const payment = paymentBadge(row.payment.status)
                    return (
                      <TableRow key={row.id} className="cursor-pointer" onClick={() => setOpenRequest({ id: row.id, observe: false })}>
                        <TableCell className="px-4 py-3">
                          <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline" onClick={() => setOpenRequest({ id: row.id, observe: false })}>{row.full_name}</button>
                          <p className="flex items-center gap-2 text-xs text-muted-foreground">{row.document_number}{row.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}{migration && <Badge variant={migration.variant} size="sm">{migration.label}</Badge>}</p>
                        </TableCell>
                        <TableCell className="px-4 py-3">{row.target_semester}</TableCell>
                        <TableCell className="px-4 py-3">{row.main_group_code} · {row.main_group_shift}</TableCell>
                        <TableCell className="px-4 py-3">{row.recursado_count > 0 ? <Badge variant="error" size="sm">{row.recursado_count} materia(s)</Badge> : '—'}</TableCell>
                        <TableCell className="px-4 py-3">
                          {row.scholarship_label ?? '—'}
                          {planReviewBadge(row) && <p className="mt-1"><Badge variant="warning" size="sm" title={row.review_reason ?? undefined}>{planReviewBadge(row)?.label}</Badge></p>}
                        </TableCell>
                        <TableCell className="px-4 py-3"><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                        <TableCell className="px-4 py-3">
                          <Badge variant={payment.variant} size="sm" title={row.payment.reasons.join('; ') || undefined}>{payment.label}</Badge>
                          {row.payment.manual_review.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Revisión manual</p>}
                        </TableCell>
                        <TableCell className="px-4 py-3">{assigneeLabel(row.assignee)}</TableCell>
                        <TableCell className="px-4 py-3">{formatShortDateInBolivia(row.submitted_at)}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </TicketsTable>
            </TicketsViewport>
          ))}
          </TabsContent>
        </Tabs>
      )}
      <RequestSheet key={`${openRequest?.id ?? 'none'}-${openRequest?.observe ? 'observe' : 'view'}`} requestId={openRequest?.id ?? null}
        startObserving={openRequest?.observe ?? false} onClose={closeRequest} />
    </div>
  )
}
