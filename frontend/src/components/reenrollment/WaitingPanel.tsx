import { Hourglass } from 'lucide-react'
import { useState } from 'react'

import { useWaitingList } from '@/api/hooks/useReenrollment'
import { EmptyState } from '@/components/shared/EmptyState'
import { PaginationFooter } from '@/components/shared/PaginationFooter'
import { TableCard } from '@/components/shared/TableCard'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { formatDateInBolivia, getTodayInBolivia } from '@/lib/boliviaDates'
import { owedView, seatTermView } from '@/lib/reenrollmentWaiting'
import { formatImportTime } from '@/lib/reenrollmentState'
import { apiErrorMessage } from '@/lib/userCredentials'

const HEADINGS = ['Estudiante', 'Semestre y grupo', 'Plan elegido', 'Le falta pagar', 'Reserva del cupo', 'Eligió el', 'Acciones']

/** «Esperando pago»: seats chosen and not yet paid. Registro does not work on them, so they never reach the board. */
export function WaitingPanel({ windowId, onOpen, onAnnul, onChangeSubjects }: {
  windowId: number; onOpen: (requestId: number) => void; onAnnul: (requestId: number) => void
  onChangeSubjects: (requestId: number) => void
}) {
  const [text, setText] = useState('')
  const [page, setPage] = useState(1)
  const search = useDebouncedValue(text, 250)
  const query = useWaitingList(windowId, search, page)
  const data = query.data
  const today = getTodayInBolivia()
  const deadline = data?.window?.payment_deadline
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Eligieron grupo y materias y todavía no completaron su pago. Entran al tablero solos cuando el pago completo se valida.
        {deadline && ` Se puede pagar hasta el ${formatDateInBolivia(deadline)} inclusive.`}
      </p>
      <div className="max-w-sm" role="search">
        <Label htmlFor="waiting-search">Buscar</Label>
        <Input id="waiting-search" type="search" value={text} placeholder="Nombre o documento" onChange={(event) => { setText(event.target.value); setPage(1) }} />
      </div>
      {query.isError && <Alert variant="error"><AlertTitle>{apiErrorMessage(query.error, 'No se pudo cargar la lista.')}</AlertTitle></Alert>}
      {data && data.total === 0 ? (
        <EmptyState icon={Hourglass} title={search.trim() ? 'Nadie coincide con esa búsqueda' : 'Nadie está esperando pago'}
          description="Aquí aparecen las elecciones que todavía no tienen el pago completo validado." />
      ) : (
        <TableCard
          tableClassName="min-w-[1100px]"
          footer={data && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span role="status" className="text-sm text-muted-foreground">{data.total} esperando pago</span>
              {pages > 1 && <PaginationFooter page={page} totalPages={pages} onPageChange={setPage} label="Paginación de esperando pago" />}
            </div>
          )}
        >
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">{HEADINGS.map((heading) => <TableHead key={heading} className="px-4">{heading}</TableHead>)}</TableRow>
          </TableHeader>
          <TableBody>
            {!data && !query.isError && <TableRow><TableCell colSpan={HEADINGS.length} role="status" className="px-4 py-10 text-center text-muted-foreground">Cargando…</TableCell></TableRow>}
            {data?.items.map((row) => {
              const term = seatTermView(row, today)
              const owed = owedView(row)
              return (
                <TableRow key={row.id} className="cursor-pointer" onClick={() => onOpen(row.id)}>
                  <TableCell className="px-4 py-3">
                    <button type="button" className="text-left font-medium text-foreground underline-offset-4 hover:underline"
                      onClick={(event) => { event.stopPropagation(); onOpen(row.id) }}>{row.full_name}</button>
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">{row.document_number}{row.is_foreign && <Badge variant="warning" size="sm">Extranjero</Badge>}</p>
                  </TableCell>
                  <TableCell className="px-4 py-3">{row.target_semester}.º · {row.main_group_code} · {row.main_group_shift}</TableCell>
                  <TableCell className="px-4 py-3">{row.plan.label ?? '—'}</TableCell>
                  <TableCell className="px-4 py-3 whitespace-normal">
                    <p className="font-medium tabular-nums text-foreground">{owed.amount}</p>
                    {owed.detail.map((line) => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}
                  </TableCell>
                  <TableCell className="min-w-44 px-4 py-3 whitespace-normal"><Badge variant={term.variant} className="h-auto py-0.5 text-left whitespace-normal sm:h-auto">{term.label}</Badge></TableCell>
                  <TableCell className="px-4 py-3 text-muted-foreground">{formatImportTime(row.chosen_at)}</TableCell>
                  <TableCell className="px-4 py-3">
                    <div className="flex flex-col items-stretch gap-1.5">
                      <Button type="button" size="sm" variant="outline" aria-label={`Cambio de materias de ${row.full_name}`}
                        onClick={(event) => { event.stopPropagation(); onChangeSubjects(row.id) }}>Cambio de materias</Button>
                      <Button type="button" size="sm" variant="destructive-outline" aria-label={`Anular la solicitud de ${row.full_name}`}
                        onClick={(event) => { event.stopPropagation(); onAnnul(row.id) }}>Anular</Button>
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TableCard>
      )}
    </div>
  )
}
