import { Download, FileSearch, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

import { useStaff } from '@/api/hooks/useReenrollment'
import {
  useCompleteSaadsMatches, useExportSaadsAudit, useImportSaadsReport, usePreviewSaadsReport, useSaadsAudit, useSaadsLetters,
  useSaadsReportImports, useWithoutTicket,
} from '@/api/hooks/useSaads'
import { FilterSelect } from '@/components/reenrollment/changes/ChangesPanel'
import { FoldingFilters } from '@/components/shared/FoldingFilters'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import { Sheet, SheetDescription, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from '@/components/ui/sheet'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/context/AuthContext'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { CHANGE_KIND_LABELS, changeLines } from '@/lib/enrollmentChangeStaff'
import { assigneeLabel } from '@/lib/reenrollmentBoard'
import { formatImportTime, requestStatus, type RequestStatusValue } from '@/lib/reenrollmentState'
import {
  AUDIT_PAGE_SIZE, AUDIT_RESULTS, activeAuditFilters, completeSummary, exportQueryParams, groupOptionLabel, importErrorList, isSelectable,
  issueLabel, previewFacts, refusedLabel, replaceNotice, resultBadge, selectableIds, totalsInOrder,
  type AuditFilters, type AuditItem, type AuditResult,
} from '@/lib/saadsAudit'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

const ALL = 'all'
const XLSX = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const RESULT_ITEMS = [{ value: ALL, label: 'Todos' }, ...AUDIT_RESULTS]
const SEMESTER_ITEMS = [{ value: ALL, label: 'Todos' }, ...Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: `Semestre ${i + 1}` }))]
const TILE_TONE: Record<string, string> = {
  success: 'border-success/32 bg-success/8 text-success-foreground',
  warning: 'border-warning/32 bg-warning/8 text-warning-foreground',
  error: 'border-destructive/32 bg-destructive/8 text-destructive-foreground',
}

/** Choose a file, check what was read from it and only then replace the current report. */
function ReportImport({ windowId }: { windowId: number }) {
  const preview = usePreviewSaadsReport(windowId)
  const importer = useImportSaadsReport(windowId)
  const imports = useSaadsReportImports(windowId)
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const failed = preview.error ?? importer.error
  const rowErrors = failed ? importErrorList(failed) : []
  const read = preview.data
  const result = importer.data
  const clear = () => { setFile(null); preview.reset(); if (input.current) input.current.value = '' }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reporte de registro del SAADS</CardTitle>
        <CardDescription>
          Sube el reporte de registro por grupo de materia (.xlsx) del SAADS antiguo. Primero ves lo que se leyó; al importarlo reemplaza al anterior de esta ventana.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
          event.preventDefault()
          if (file) preview.mutate(file)
        }}>
          <div className="min-w-0 flex-1 basis-64">
            <Label htmlFor="saads-report-file">Reporte del SAADS (.xlsx)</Label>
            <Input id="saads-report-file" ref={input} type="file" accept={XLSX}
              onChange={(event) => { preview.reset(); importer.reset(); setFile(event.target.files?.[0] ?? null) }} />
          </div>
          <Button type="submit" variant={read ? 'outline' : 'default'} disabled={!file || preview.isPending || importer.isPending}>
            <FileSearch aria-hidden="true" />{preview.isPending ? 'Leyendo…' : 'Revisar archivo'}
          </Button>
        </form>
        {failed && (
          <Alert variant="error" role="alert">
            <AlertTitle>{apiErrorMessage(failed, 'No se pudo leer el reporte.')}</AlertTitle>
            {rowErrors.length > 0 && <AlertDescription><ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">{rowErrors.map((e) => <li key={e}>{e}</li>)}</ul></AlertDescription>}
          </Alert>
        )}
        {read && file && (
          <div role="group" aria-label="Lo que se leyó" className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
              {previewFacts(read).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-semibold tabular-nums text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
            {read.unknown_documents.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">Ver los documentos que no son de ningún estudiante</summary>
                <p className="mt-1 max-h-24 overflow-y-auto wrap-anywhere">{read.unknown_documents.join(', ')}</p>
              </details>
            )}
            {replaceNotice(read) && <p className="text-sm font-medium text-warning-foreground">{replaceNotice(read)}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={importer.isPending} onClick={() => importer.mutate(file, { onSuccess: clear })}>
                <Upload aria-hidden="true" />{importer.isPending ? 'Importando…' : read.current ? 'Importar y reemplazar' : 'Importar reporte'}
              </Button>
              <Button variant="outline" disabled={importer.isPending} onClick={clear}>Cancelar</Button>
            </div>
          </div>
        )}
        {result && (
          <Alert variant="success" role="status">
            <AlertTitle>Reporte importado: período {result.period} · {result.offerings} materia(s) abiertas · {result.students} estudiante(s).</AlertTitle>
            {result.replaced && <AlertDescription>Reemplazó el reporte anterior.</AlertDescription>}
          </Alert>
        )}
        {imports.data && imports.data.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-foreground">Historial de importaciones ({imports.data.length})</summary>
            <ul className="mt-2 divide-y rounded-lg border" aria-label="Importaciones del reporte">
              {imports.data.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span className="min-w-0 font-medium text-foreground wrap-anywhere">{row.file_name ?? 'Sin nombre'}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatImportTime(row.imported_at)}{row.user ? ` · ${row.user}` : ''} · {row.offerings} materia(s) abiertas · {row.students} estudiante(s)
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

function DetailSheet({ item, onClose, onOpenRequest, onOpenChange }: {
  item: AuditItem | null; onClose: () => void; onOpenRequest: (id: number) => void; onOpenChange: (id: number) => void
}) {
  const badge = item ? resultBadge(item.result) : null
  const pending = item?.pending_change
  return (
    <Sheet open={item !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetPopup className="sm:max-w-xl">
        <SheetHeader className="border-b bg-card">
          {badge && <div className="pr-10"><Badge variant={badge.variant}>{badge.label}</Badge></div>}
          <SheetTitle>{item?.student ?? 'Ticket'}</SheetTitle>
          <SheetDescription>{item && <>{item.document_number} · Semestre {item.semester} · Grupo {item.group_code}</>}</SheetDescription>
          {item && <div><Button size="xs" variant="outline" onClick={() => { onClose(); onOpenRequest(item.request_id) }}>Ver solicitud #{item.request_id}</Button></div>}
        </SheetHeader>
        <SheetPanel className="space-y-3">
          {pending && (
            <Alert variant="warning">
              <AlertTitle>{CHANGE_KIND_LABELS[pending.kind]} pendiente</AlertTitle>
              <AlertDescription className="space-y-2">
                <ul>{changeLines(pending).map((line) => <li key={line}>{line}</li>)}</ul>
                <p>La auditoría compara con lo que el ticket tiene hoy: el cambio se aplica al completarlo.</p>
                <div><Button size="xs" variant="outline" onClick={() => { onClose(); onOpenChange(pending.id) }}>Ver cambio #{pending.id}</Button></div>
              </AlertDescription>
            </Alert>
          )}
          {item && item.issues.length === 0 && <p className="text-sm text-muted-foreground">Sin diferencias: lo registrado en el SAADS coincide con el ticket.</p>}
          {item && item.issues.length > 0 && (
            <ul className="divide-y rounded-lg border text-sm" aria-label="Diferencias">
              {item.issues.map((issue) => (
                <li key={`${issue.kind}-${issue.subject_code}-${issue.name}-${issue.found_letter}`} className="space-y-1 px-3 py-2">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge variant="warning" size="sm">{issueLabel(issue.kind)}</Badge>
                    <span className="font-mono text-xs">{issue.subject_code}</span>
                    <span className="font-medium text-foreground">{issue.name}</span>
                  </p>
                  {(issue.expected_letter || issue.found_letter) && (
                    <p className="text-xs text-muted-foreground">
                      Esperada: <span className="font-mono font-semibold text-foreground">{issue.expected_letter ?? '—'}</span>
                      {' · '}En SAADS: <span className="font-mono font-semibold text-foreground">{issue.found_letter ?? '—'}</span>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  )
}

function BulkComplete({ windowId, ids, names, onDone }: { windowId: number; ids: number[]; names: Map<number, string>; onDone: () => void }) {
  const complete = useCompleteSaadsMatches(windowId)
  const [open, setOpen] = useState(false)
  // The refused tickets keep their names after the list reloads.
  const [asked, setAsked] = useState(names)
  const result = complete.data
  const close = () => { setOpen(false); if (result) onDone() }
  return (
    <>
      <Button disabled={ids.length === 0 || complete.isPending} onClick={() => { complete.reset(); setAsked(names); setOpen(true) }}>
        Marcar como realizadas ({ids.length})
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close() }}>
        <DialogPopup className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{result ? 'Resultado' : `Marcar ${ids.length} ticket(s) como realizados`}</DialogTitle>
            <DialogDescription>
              {result ? completeSummary(result) : 'Se aplican las mismas reglas que una por una (pago, cédula o documento migratorio aprobado, cambios y tickets abiertos, grupos asignados, correlativas). Los que no las cumplan se rechazan con su motivo.'}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-3">
            {complete.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(complete.error, 'No se pudieron marcar los tickets.')}</AlertTitle></Alert>}
            {result && result.refused.length > 0 && (
              <ul className="divide-y rounded-lg border text-sm" aria-label="Tickets rechazados">
                {result.refused.map((row) => (
                  <li key={row.request_id} className="px-3 py-2"><span className="font-medium">{refusedLabel(row, asked)}</span> · {row.reason}</li>
                ))}
              </ul>
            )}
          </DialogPanel>
          <DialogFooter>
            {result ? <Button onClick={close}>Cerrar</Button> : (
              <>
                <Button variant="outline" onClick={close}>Cancelar</Button>
                <Button disabled={complete.isPending} onClick={() => complete.mutate(ids)}>Confirmar</Button>
              </>
            )}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  )
}

/** Students the report registers who have no sent request in the window. */
function WithoutTicket({ windowId }: { windowId: number }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const list = useWithoutTicket(windowId, useDebouncedValue(search, 250), page)
  const data = list.data
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">En SAADS sin ticket</CardTitle>
        <CardDescription>Estudiantes registrados en el reporte que no tienen una solicitud enviada en esta ventana (incluye las anuladas y las que esperan pago).</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input type="search" aria-label="Buscar en SAADS sin ticket" placeholder="Buscar por nombre o documento" value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1) }} className="sm:max-w-sm" />
        {list.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(list.error, 'No se pudo cargar la lista.')}</AlertTitle></Alert>}
        {!data && !list.isError && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
        {data && (
          <>
            <ul className="divide-y rounded-lg border text-sm" aria-label="En SAADS sin ticket">
              {data.items.map((row) => (
                <li key={row.document_number} className="space-y-0.5 px-4 py-2">
                  <p className="font-medium text-foreground">{row.name} <span className="font-normal text-muted-foreground">· {row.document_number}</span></p>
                  <p className="text-xs text-muted-foreground wrap-anywhere">{row.subjects.join(', ')}</p>
                </li>
              ))}
              {data.items.length === 0 && <li className="px-4 py-3 text-muted-foreground">Ningún estudiante.</li>}
            </ul>
            <p role="status" className="text-xs text-muted-foreground">{data.total} estudiante(s)</p>
            <PaginationFooter page={page} totalPages={pages} onPageChange={setPage} label="Paginación de estudiantes sin ticket" />
          </>
        )}
      </CardContent>
    </Card>
  )
}

/** Audit of the window's tickets against the imported SAADS registration report. */
export function SaadsAuditPanel({ windowId, onOpenRequest, onOpenChange }: {
  windowId: number; onOpenRequest: (id: number) => void; onOpenChange: (id: number) => void
}) {
  const { user } = useAuth()
  const staff = useStaff()
  const letters = useSaadsLetters(windowId)
  const exportAudit = useExportSaadsAudit()
  const [view, setView] = useState<'tickets' | 'without'>('tickets')
  const [filters, setFilters] = useState<AuditFilters>({ result: '', semester: '', groupId: '', assignee: '', page: 1 })
  const [selected, setSelected] = useState<number[]>([])
  const [detail, setDetail] = useState<AuditItem | null>(null)
  const audit = useSaadsAudit(windowId, filters)
  const update = (patch: Partial<AuditFilters>) => { setSelected([]); setFilters((f) => ({ ...f, page: 1, ...patch })) }
  const data = audit.data
  const total = data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE))
  const items = data?.items ?? []
  const selectable = selectableIds(items)
  const allSelected = selectable.length > 0 && selectable.every((id) => selected.includes(id))
  const groupItems = [{ value: ALL, label: 'Todos' }, ...(letters.data?.groups ?? [])
    .filter((g) => !filters.semester || String(g.semester) === filters.semester)
    .map((g) => ({ value: String(g.group_id), label: groupOptionLabel(g) }))]
  const assigneeItems = [
    { value: ALL, label: 'Todos' },
    { value: 'me', label: `Mis solicitudes${user ? ` (${user.full_name})` : ''}` },
    { value: 'none', label: 'Sin asignar' },
    ...(staff.data?.filter((m) => m.id !== user?.id).map((m) => ({ value: String(m.id), label: m.full_name })) ?? []),
  ]

  return (
    <div className="space-y-4">
      <ReportImport windowId={windowId} />
      {audit.isError && <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(audit.error, 'No se pudo cargar la auditoría.')}</AlertTitle></Alert>}
      {!data && !audit.isError && <p role="status" className="text-sm text-muted-foreground">Cargando auditoría…</p>}
      {data && !data.report && (
        <Alert variant="warning"><AlertTitle>Todavía no importaste el reporte del SAADS de esta ventana. Impórtalo para auditar los tickets.</AlertTitle></Alert>
      )}
      {data?.report && (
        <>
          <p className="text-sm text-muted-foreground wrap-anywhere">
            Último reporte: {data.report.file_name ?? 'sin nombre'} · {formatImportTime(data.report.imported_at)} · {data.report.offerings} materia(s) abiertas · {data.report.students} estudiante(s).
          </p>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7" aria-label="Totales por resultado">
            {totalsInOrder(data.totals).map((tile) => (
              <li key={tile.value}>
                <button type="button" aria-pressed={filters.result === tile.value}
                  onClick={() => { setView('tickets'); update({ result: filters.result === tile.value ? '' : tile.value }) }}
                  className={cn('h-full w-full rounded-lg border p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    tile.count > 0 ? TILE_TONE[tile.variant] : 'bg-card text-muted-foreground',
                    filters.result === tile.value && 'ring-2 ring-ring')}>
                  <span className="block text-2xl font-semibold tabular-nums">{tile.count}</span>
                  <span className="block text-xs">{tile.label}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl aria-label="Qué se revisa">
              <SegmentedControlItem aria-pressed={view === 'tickets'} data-pressed={view === 'tickets' ? '' : undefined} onClick={() => setView('tickets')}>Tickets</SegmentedControlItem>
              <SegmentedControlItem aria-pressed={view === 'without'} data-pressed={view === 'without' ? '' : undefined} onClick={() => setView('without')}>
                Sin ticket ({data.without_ticket_total})
              </SegmentedControlItem>
            </SegmentedControl>
            <div className="flex flex-wrap items-center gap-2">
              {exportAudit.isError && <p role="alert" className="text-sm text-destructive-foreground">No se pudo exportar la auditoría.</p>}
              <Button variant="outline" disabled={exportAudit.isPending} onClick={() => exportAudit.mutate({ windowId, params: exportQueryParams(filters) })}>
                <Download aria-hidden="true" />Exportar Excel
              </Button>
              {view === 'tickets' && (
                <BulkComplete windowId={windowId} ids={selected} names={new Map(items.map((row) => [row.request_id, row.student]))} onDone={() => setSelected([])} />
              )}
            </div>
          </div>
        </>
      )}

      {data?.report && view === 'without' && <WithoutTicket windowId={windowId} />}
      {data?.report && view === 'tickets' && (
        <>
          <FoldingFilters id="audit-filters" count={activeAuditFilters(filters)} className="sm:grid-cols-2 lg:grid-cols-4">
            <FilterSelect id="audit-result" label="Resultado" value={filters.result} items={RESULT_ITEMS} onChange={(value) => update({ result: value as AuditResult | '' })} />
            <FilterSelect id="audit-semester" label="Semestre" value={filters.semester} items={SEMESTER_ITEMS} onChange={(value) => update({ semester: value, groupId: '' })} />
            <FilterSelect id="audit-group" label="Grupo" value={filters.groupId} items={groupItems} onChange={(value) => update({ groupId: value })} />
            <FilterSelect id="audit-assignee" label="Responsable" value={filters.assignee} items={assigneeItems} onChange={(value) => update({ assignee: value })} />
          </FoldingFilters>
          {pages > 1 && (
            <p className="text-right text-xs text-muted-foreground">La casilla de la cabecera marca solo los tickets que coinciden en esta página.</p>
          )}
          <TableCard
            tableClassName="min-w-[880px]"
            footer={(
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span role="status" className="text-sm text-muted-foreground">{total} ticket(s)</span>
                <PaginationFooter page={filters.page} totalPages={pages} label="Paginación de la auditoría"
                  onPageChange={(page) => { setSelected([]); setFilters((f) => ({ ...f, page })) }} />
              </div>
            )}
          >
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="w-10 px-4">
                  <Checkbox aria-label="Seleccionar todos los que coinciden" checked={allSelected} disabled={selectable.length === 0}
                    onCheckedChange={(checked) => setSelected(checked ? selectable : [])} />
                </TableHead>
                {['Estudiante', 'Resultado', 'Semestre', 'Grupo', 'Estado', 'Responsable'].map((heading) => <TableHead key={heading} className="px-4">{heading}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 && <TableRow><TableCell colSpan={7} className="px-4 py-10 text-center text-muted-foreground">No hay tickets con estos filtros.</TableCell></TableRow>}
              {items.map((row) => {
                const badge = resultBadge(row.result)
                const status = requestStatus(row.status as RequestStatusValue)
                return (
                  <TableRow key={row.request_id}>
                    <TableCell className="px-4 py-3">
                      {isSelectable(row) && (
                        <Checkbox aria-label={`Seleccionar a ${row.student}`} checked={selected.includes(row.request_id)}
                          onCheckedChange={(checked) => setSelected((cur) => checked ? [...cur, row.request_id] : cur.filter((id) => id !== row.request_id))} />
                      )}
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline" onClick={() => setDetail(row)}>{row.student}</button>
                      <p className="text-xs text-muted-foreground">{row.document_number}</p>
                    </TableCell>
                    <TableCell className="px-4 py-3">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                        {row.pending_change && <Badge variant="info" size="sm">{CHANGE_KIND_LABELS[row.pending_change.kind]} pendiente</Badge>}
                        {row.issues.length > 0 && <span className="text-xs text-muted-foreground">{row.issues.length} diferencia(s)</span>}
                      </span>
                    </TableCell>
                    <TableCell className="px-4 py-3">{row.semester}</TableCell>
                    <TableCell className="px-4 py-3">{row.group_code}</TableCell>
                    <TableCell className="px-4 py-3"><Badge variant={status.variant}>{status.label}</Badge></TableCell>
                    <TableCell className="px-4 py-3">{assigneeLabel(row.assignee)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </TableCard>
        </>
      )}
      <DetailSheet item={detail} onClose={() => setDetail(null)} onOpenRequest={onOpenRequest} onOpenChange={onOpenChange} />
    </div>
  )
}
