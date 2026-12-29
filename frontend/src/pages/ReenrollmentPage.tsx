import { CalendarPlus, ChevronDown, Download, ListFilter, Inbox as InboxIcon } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useExportRequests, useInbox, useReenrollmentWindows, useSaveWindow, useStaff, useWindowGroups, useWindowMetrics, useWindowReadiness } from '@/api/hooks/useReenrollment'
import { usePendingChangeCount } from '@/api/hooks/useEnrollmentChanges'
import { BulkAssignBar } from '@/components/reenrollment/BulkAssignBar'
import { ChangeSheet } from '@/components/reenrollment/changes/ChangeSheet'
import { ChangesPanel } from '@/components/reenrollment/changes/ChangesPanel'
import { ElectivesCard } from '@/components/reenrollment/ElectivesCard'
import { MetricsPanel } from '@/components/reenrollment/MetricsPanel'
import { PaymentCard } from '@/components/reenrollment/PaymentCard'
import { RequestBoard } from '@/components/reenrollment/RequestBoard'
import { RequestSheet } from '@/components/reenrollment/RequestSheet'
import { SaadsAuditPanel } from '@/components/reenrollment/SaadsAuditPanel'
import { SaadsLettersCard } from '@/components/reenrollment/SaadsLettersCard'
import { WaitingPanel } from '@/components/reenrollment/WaitingPanel'
import { STICKY_HEAD, TicketsTable, TicketsViewport, VIEWPORT_PAGE, VIEWPORT_TAB } from '@/components/reenrollment/TicketsViewport'
import { EmptyState } from '@/components/shared/EmptyState'
import { SortButton } from '@/components/shared/SortButton'
import { PageHeader } from '@/components/shared/PageHeader'
import { ViewSwitch } from '@/components/shared/ViewSwitch'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import { useStoredView } from '@/hooks/use-stored-view'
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
import { DEFAULT_PAYMENT_DAYS, DEFAULT_SEAT_DAYS, windowDaysProblem, windowDaysText } from '@/lib/reenrollmentWaiting'
import { VIEW_STORAGE_KEY, activeFilterCount, assigneeLabel } from '@/lib/reenrollmentBoard'
import { ariaSort, effectiveSort, nextSort, toggleIds, type InboxSort } from '@/lib/reenrollmentBulk'
import { inboxRegularizadoBadge } from '@/lib/migrationDocumentsState'
import { apiErrorMessage } from '@/lib/userCredentials'
import { windowDeadlines } from '@/lib/enrollmentChangeStaff'
import { changeIdFromParams, hasRequestParam, requestIdFromParams, withoutChangeParam, withoutRequestParams } from '@/lib/reenrollmentRequestLink'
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
const CANCELLED_ITEMS = [
  { value: 'hide', label: 'Ocultar' },
  { value: 'show', label: 'Mostrar' },
]
const FOREIGN_ITEMS = [
  { value: 'all', label: 'Todas' },
  { value: 'national', label: 'Bolivianos' },
  { value: 'foreign', label: 'Extranjeros' },
]
// Columns the server can sort by (the key is the `sort` query value); the others are plain headings.
const TABLE_HEADINGS: { label: string; sort?: InboxSort }[] = [
  { label: 'Estudiante', sort: 'student' }, { label: 'Semestre', sort: 'semester' }, { label: 'Grupo' }, { label: 'Recursado' }, { label: 'Beca' },
  { label: 'Estado' }, { label: 'Pago', sort: 'payment' }, { label: 'Responsable' }, { label: 'Enviada', sort: 'submitted' },
]
const EMPTY_FORM = {
  id: undefined as number | undefined, term_code: '', starts_on: '', ends_on: '',
  seat_days: String(DEFAULT_SEAT_DAYS), payment_days: String(DEFAULT_PAYMENT_DAYS),
  group_changes_until: '', withdrawals_until: '',
}
const DEADLINES = [
  { field: 'group_changes_until', label: 'Último día para pedir cambio de grupo', help: 'Hasta ese día inclusive un estudiante con su rematrícula realizada puede pedirlo; sin fecha, no puede.' },
  { field: 'withdrawals_until', label: 'Último día para pedir retiro de materia', help: 'Igual, para retirar materias. Registro puede crear cambios en cualquier momento.' },
] as const

function WindowForm({ initial, onDone }: { initial: typeof EMPTY_FORM; onDone: () => void }) {
  const [form, setForm] = useState(initial)
  const save = useSaveWindow()
  const daysProblem = windowDaysProblem(form.seat_days, form.payment_days)
  const daysText = windowDaysText(form.seat_days, form.payment_days, form.ends_on)
  return (
    <form
      className="grid gap-3 rounded-lg border p-4 sm:grid-cols-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!daysProblem) {
          save.mutate({
            ...form, seat_days: Number(form.seat_days), payment_days: Number(form.payment_days),
            ...windowDeadlines(form.group_changes_until, form.withdrawals_until),
          }, { onSuccess: onDone })
        }
      }}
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
      <div className="sm:col-start-1">
        <Label htmlFor="window-seat-days">Días de reserva del cupo</Label>
        <Input id="window-seat-days" inputMode="numeric" value={form.seat_days} aria-describedby="window-days-text"
          onChange={(event) => setForm((f) => ({ ...f, seat_days: event.target.value }))} />
      </div>
      <div>
        <Label htmlFor="window-payment-days">Días para pagar tras el cierre</Label>
        <Input id="window-payment-days" inputMode="numeric" value={form.payment_days} aria-describedby="window-days-text"
          onChange={(event) => setForm((f) => ({ ...f, payment_days: event.target.value }))} />
      </div>
      {DEADLINES.map(({ field, label, help }) => (
        <div key={field} className="sm:col-span-2">
          <Label htmlFor={`window-${field}`}>{label}</Label>
          <Input id={`window-${field}`} type="date" value={form[field]} aria-describedby={`window-${field}-help`}
            onChange={(event) => setForm((f) => ({ ...f, [field]: event.target.value }))} />
          <p id={`window-${field}-help`} className="mt-1 text-xs text-muted-foreground">{help}</p>
        </div>
      ))}
      <div className="flex items-end gap-2 sm:col-span-4">
        <Button type="submit" disabled={save.isPending || !form.term_code || !form.starts_on || !form.ends_on || daysProblem !== null}>Guardar</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancelar</Button>
      </div>
      <p id="window-days-text" className={cn('text-xs sm:col-span-4', daysProblem ? 'text-destructive-foreground' : 'text-muted-foreground')}>
        {daysProblem ?? `${daysText} El cupo se libera cuando un reporte completo posterior no muestra el pago.`}
      </p>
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
  // On a wide screen the closed card is a plain line of text: the list below gets the height.
  return (
    <Card className={cn(!open && 'lg:border-transparent lg:bg-transparent lg:shadow-none lg:before:hidden')}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 p-4 lg:px-4 lg:py-0.5">
          <CollapsibleTrigger className="group/windows flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-info/40">
            <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none group-data-[panel-open]/windows:rotate-180" />
            <span className="min-w-0 lg:flex lg:flex-wrap lg:items-center lg:gap-x-3">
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
          {!editing && <Button size="sm" onClick={() => edit(EMPTY_FORM)}><CalendarPlus aria-hidden="true" />Nueva ventana</Button>}
        </CardHeader>
        <CollapsiblePanel>
          <CardContent className="space-y-3 p-4 pt-0">
            <p className="text-sm text-muted-foreground">Entre estas fechas los estudiantes eligen grupo y materias; el pago se puede hacer hasta el plazo de pago. Los grupos y cupos del período se cargan en Gestión académica.</p>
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
                        {window.requests && ` · ${(window.requests as Partial<Record<string, number>>).por_pagar ?? 0} esperando pago · ${window.requests.pendiente} pendiente(s) · ${window.requests.observada} observada(s) · ${window.requests.realizada} realizada(s) · ${window.requests.anulada} anulada(s)`}
                      </p>
                    </button>
                    <Button size="sm" variant="outline" onClick={() => edit({
                      id: window.id, term_code: window.term_code, starts_on: window.starts_on, ends_on: window.ends_on,
                      seat_days: String(window.seat_days ?? DEFAULT_SEAT_DAYS), payment_days: String(window.payment_days ?? DEFAULT_PAYMENT_DAYS),
                      group_changes_until: window.group_changes_until ?? '', withdrawals_until: window.withdrawals_until ?? '',
                    })}>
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

export function ReenrollmentPage() {
  const { user } = useAuth()
  const staff = useStaff()
  const [view, chooseView] = useStoredView(VIEW_STORAGE_KEY)
  const windows = useReenrollmentWindows()
  const [windowId, setWindowId] = useState<number | undefined>()
  const [filters, setFilters] = useState<InboxFilters>({ status: 'pendiente', semester: '', search: '', foreign: 'all', page: 1, assignee: '', group: '' })
  const [tab, setTab] = useState<'requests' | 'changes' | 'waiting' | 'audit' | 'setup'>('requests')
  // Below xl the filters fold behind one button; the board keeps «Anulada» (usually empty) out until asked for.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const [openRequest, setOpenRequest] = useState<{ id: number; observe: boolean; annul?: boolean } | null>(null)
  // The top-bar search and the student file open a request with ?request=<id> (?solicitud=<id> still works); a new id in the link opens that request's sheet.
  const [searchParams, setSearchParams] = useSearchParams()
  const requestParam = requestIdFromParams(searchParams)
  const [seenRequestParam, setSeenRequestParam] = useState<number | null>(null)
  if (requestParam !== seenRequestParam) {
    setSeenRequestParam(requestParam)
    if (requestParam) setOpenRequest({ id: requestParam, observe: false })
  }
  // A link ?change=<id> opens the «Cambios» tab with that change.
  const changeParam = changeIdFromParams(searchParams)
  const [seenChangeParam, setSeenChangeParam] = useState<number | null>(null)
  const [openChange, setOpenChange] = useState<{ id: number; reject: boolean } | null>(null)
  if (changeParam !== seenChangeParam) {
    setSeenChangeParam(changeParam)
    if (changeParam) {
      setTab('changes')
      setOpenChange({ id: changeParam, reject: false })
    }
  }
  const closeChange = () => {
    setOpenChange(null)
    if (changeParam) setSearchParams(withoutChangeParam, { replace: true })
  }
  const closeRequest = () => {
    setOpenRequest(null)
    if (hasRequestParam(searchParams)) setSearchParams(withoutRequestParams, { replace: true })
  }
  // Rows marked for «Tomar selección» / «Asignar a…»; a new window or filter starts a new selection (a sort or a page keeps it).
  const [selected, setSelected] = useState<Set<number>>(() => new Set())
  const list = windows.data ?? []
  const activeId = windowId ?? (list.find((w) => w.is_open) ?? list[0])?.id
  const activeWindow = list.find((w) => w.id === activeId)
  const windowGroups = useWindowGroups(activeId)
  const groupItems = groupFilterItems(windowGroups.data, filters.semester)
  const inbox = useInbox(activeId, filters, view === 'table')
  const waiting = useWindowMetrics(activeId).data?.waiting_payment
  const pendingChanges = usePendingChangeCount(activeId).data
  const exportRequests = useExportRequests()
  // A group belongs to one window: switching windows drops the group filter.
  const selectWindow = (id: number) => {
    setWindowId(id)
    setSelected(new Set())
    setFilters((current) => ({ ...current, page: 1, group: '' }))
  }
  // A semester narrows the group list: changing it clears a group of another semester.
  const update = (patch: Partial<InboxFilters>) => {
    setSelected(new Set())
    setFilters((current) => withInboxFilter(current, patch, windowGroups.data))
  }
  // A heading sorts the list on the server; the first page of the new order is shown.
  const sortBy = (column: InboxSort) => setFilters((current) => ({ ...current, ...nextSort(current, column), page: 1 }))
  const sortDir = (column: InboxSort) => (effectiveSort(filters).sort === column ? effectiveSort(filters).dir : null)
  const pageIds = inbox.data?.items.map((row) => row.id) ?? []
  const pageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const assigneeItems = [
    { value: ALL, label: 'Todos' },
    { value: 'me', label: `Mis solicitudes${user ? ` (${user.full_name})` : ''}` },
    { value: 'none', label: 'Sin asignar' },
    ...(staff.data?.filter((member) => member.id !== user?.id).map((member) => ({ value: String(member.id), label: member.full_name })) ?? []),
  ]
  const filterCount = activeFilterCount(filters, view)
  const total = inbox.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / INBOX_PAGE_SIZE))

  // The tickets list scrolls inside its own container while the rest of the page stays in place.
  const fixedList = activeId !== undefined && tab === 'requests'
  return (
    <div className={cn('space-y-5', fixedList && [VIEWPORT_PAGE, 'lg:gap-1 short:gap-1'])}>
      <PageHeader className="max-lg:[&_p]:hidden lg:sr-only" title="Rematrícula" description="Solicitudes con el pago validado. Regístralas en el sistema académico y márcalas como realizadas, u obsérvalas con un mensaje para el estudiante." />
      {windows.isError && <Alert variant="error" role="alert"><AlertTitle>No se pudieron cargar las ventanas de rematrícula.</AlertTitle></Alert>}
      {windows.data && <WindowsCard windows={list} selectedId={activeId} onSelect={selectWindow} />}

      {activeId !== undefined && (
        <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className={cn(fixedList && 'lg:min-h-0 lg:flex-1', 'lg:gap-1')}>
          {/* The daily work (tickets) comes first; the period setup lives in its own tab. The list actions share the tabs' row. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <TabsList className="max-w-full justify-start overflow-x-auto [scrollbar-width:none]">
              <TabsTrigger value="requests">Solicitudes</TabsTrigger>
              <TabsTrigger value="changes">Cambios{pendingChanges !== undefined && <Badge variant={pendingChanges > 0 ? 'warning' : 'outline'} size="sm" className="ml-1.5 tabular-nums">{pendingChanges}</Badge>}</TabsTrigger>
              <TabsTrigger value="waiting">Esperando pago{waiting !== undefined && <Badge variant="outline" size="sm" className="ml-1.5 tabular-nums">{waiting}</Badge>}</TabsTrigger>
              <TabsTrigger value="audit">Auditoría SAADS</TabsTrigger>
              <TabsTrigger value="setup">Configuración del período</TabsTrigger>
            </TabsList>
            {tab === 'requests' && (
              <div className="flex flex-wrap items-center gap-2">
                {exportRequests.isError && <p role="alert" className="text-sm text-destructive-foreground">No se pudo exportar las solicitudes.</p>}
                <Button variant="outline" size="sm" disabled={exportRequests.isPending} onClick={() => exportRequests.mutate({ windowId: activeId, filters: view === 'board' ? { ...filters, status: '' } : filters })}>
                  <Download aria-hidden="true" />Exportar Excel
                </Button>
                <ViewSwitch label="Vista de solicitudes" view={view} onChange={chooseView} />
              </div>
            )}
          </div>
          <TabsContent value="changes" className="pt-4">
            <ChangesPanel key={activeId} windowId={activeId} onOpen={(id, reject = false) => setOpenChange({ id, reject })} />
          </TabsContent>
          <TabsContent value="setup" className="space-y-5 pt-4">
            <ReadinessCard windowId={activeId} />
            <ElectivesCard windowId={activeId} />
            <SaadsLettersCard key={activeId} windowId={activeId} />
            {activeWindow && <PaymentCard window={activeWindow} />}
          </TabsContent>
          <TabsContent value="audit" className="pt-4">
            <SaadsAuditPanel key={activeId} windowId={activeId} onOpenRequest={(id) => setOpenRequest({ id, observe: false })}
              onOpenChange={(id) => setOpenChange({ id, reject: false })} />
          </TabsContent>
          <TabsContent value="waiting" className="pt-4">
            <WaitingPanel key={activeId} windowId={activeId} onOpen={(id) => setOpenRequest({ id, observe: false })}
              onAnnul={(id) => setOpenRequest({ id, observe: false, annul: true })}
              onChangeSubjects={(id) => setOpenRequest({ id, observe: true })} />
          </TabsContent>
          <TabsContent value="requests" className={cn('space-y-3 pt-3', VIEWPORT_TAB, 'lg:gap-1 lg:pt-0')}>
          <div className="space-y-3 lg:space-y-0">
          <MetricsPanel windowId={activeId} className="lg:rounded-b-none lg:border-b-0 lg:before:hidden" />
          <div className="rounded-lg border lg:rounded-t-none">
          <Button variant="ghost" className="w-full justify-between rounded-lg px-3 xl:hidden" aria-expanded={filtersOpen} aria-controls="inbox-filters"
            onClick={() => setFiltersOpen((open) => !open)}>
            <span className="flex items-center gap-2"><ListFilter aria-hidden="true" />Filtros{filterCount > 0 && ` (${filterCount})`}</span>
            <ChevronDown aria-hidden="true" className={cn('transition-transform duration-200 motion-reduce:transition-none', filtersOpen && 'rotate-180')} />
          </Button>
          <div id="inbox-filters" className={cn('grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 xl:gap-x-2 xl:gap-y-1 xl:px-2 xl:pb-1 xl:pt-1 xl:[&_label]:mb-0.5 xl:[&_label]:text-[0.6875rem] xl:[&_label]:leading-3', !filtersOpen && 'max-xl:hidden', filtersOpen && 'max-xl:border-t')} role="search">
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
            {view === 'board' && <div>
              <Label htmlFor="inbox-cancelled">Anuladas</Label>
              <Select value={showCancelled ? 'show' : 'hide'} items={CANCELLED_ITEMS} onValueChange={(value) => setShowCancelled(value === 'show')}>
                <SelectTrigger id="inbox-cancelled"><SelectValue /></SelectTrigger>
                <SelectPopup>
                  {CANCELLED_ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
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
          </div>
          </div>

          {view === 'table' && <BulkAssignBar selected={selected} onSelectionChange={setSelected} onClear={() => setSelected(new Set())} />}
          {view === 'board' && <RequestBoard windowId={activeId} filters={filters} showCancelled={showCancelled} onOpen={(id, observe = false) => setOpenRequest({ id, observe })} />}
          {view === 'table' && inbox.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(inbox.error, 'No se pudieron cargar las solicitudes.')}</AlertTitle></Alert>}
          {view === 'table' && (inbox.data && total === 0 ? (
            <EmptyState illustration="empty-inbox" icon={InboxIcon} title="No hay solicitudes con estos filtros" description="Las solicitudes aparecen aquí cuando se valida el pago del estudiante." />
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
                    <TableHead className={cn('w-10 px-4', STICKY_HEAD)}>
                      <Checkbox aria-label="Seleccionar la página" checked={pageSelected} disabled={pageIds.length === 0}
                        onCheckedChange={(on) => setSelected((current) => toggleIds(current, pageIds, Boolean(on)))} />
                    </TableHead>
                    {TABLE_HEADINGS.map((heading) => (
                      <TableHead key={heading.label} aria-sort={heading.sort ? ariaSort(filters, heading.sort) : undefined} className={cn('px-4', STICKY_HEAD)}>
                        {heading.sort ? <SortButton label={heading.label} dir={sortDir(heading.sort)} onClick={() => sortBy(heading.sort!)} /> : heading.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!inbox.data && <TableRow><TableCell colSpan={10} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando solicitudes…</TableCell></TableRow>}
                  {inbox.data?.items.map((row) => {
                    const status = requestStatus(row.status)
                    const migration = inboxRegularizadoBadge(row.migration_regularizado)
                    const payment = paymentBadge(row.payment.status)
                    return (
                      <TableRow key={row.id} className="cursor-pointer" data-state={selected.has(row.id) ? 'selected' : undefined} onClick={() => setOpenRequest({ id: row.id, observe: false })}>
                        <TableCell className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                          <Checkbox aria-label={`Seleccionar a ${row.full_name}`} checked={selected.has(row.id)}
                            onCheckedChange={(on) => setSelected((current) => toggleIds(current, [row.id], Boolean(on)))} />
                        </TableCell>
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
                        <TableCell className="px-4 py-3"><Badge variant={status.variant}>{status.label}</Badge>{row.status === 'anulada' && row.released_at && <p className="mt-1 text-xs text-muted-foreground">Lugar liberado</p>}</TableCell>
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
      <RequestSheet key={`${openRequest?.id ?? 'none'}-${openRequest?.observe ? 'observe' : openRequest?.annul ? 'annul' : 'view'}`} requestId={openRequest?.id ?? null}
        startObserving={openRequest?.observe ?? false} startAnnulling={openRequest?.annul ?? false} onClose={closeRequest}
        onOpenChange={(id) => { closeRequest(); setOpenChange({ id, reject: false }) }} />
      <ChangeSheet key={`${openChange?.id ?? 'none'}-${openChange?.reject ? 'reject' : 'view'}`} changeId={openChange?.id ?? null}
        startRejecting={openChange?.reject ?? false} onClose={closeChange}
        onOpenRequest={(id) => { closeChange(); setOpenRequest({ id, observe: false }) }} />
    </div>
  )
}
