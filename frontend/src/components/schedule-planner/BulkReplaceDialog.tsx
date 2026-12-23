import { useMemo, useState } from 'react'

import { useAcademicTeacherSearch } from '@/api/hooks/useAcademicManagement'
import { useBulkReplacePreview } from '@/api/hooks/useSchedulePlanner'
import type { BulkReplaceRequest } from '@/api/types'
import { TeacherCombobox } from '@/components/academic-management/TeacherCombobox'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TEACHER_SEARCH_PAGE_SIZE } from '@/lib/academicManagementState'
import {
  buildReplaceReview,
  defaultCheckedIds,
  formatDmy,
  loadSentence,
  plannerErrorMessage,
  replaceSentence,
  reviewCounts,
  teachersWithBlocks,
} from '@/lib/schedulePlannerBulk'
import type { ReviewRow, ReviewStatus } from '@/lib/schedulePlannerBulk'
import { cn } from '@/lib/utils'

import type { PlannerData } from './plannerUi'
import type { BulkActions } from './useBulkActions'

interface BulkReplaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PlannerData
  /** The selected blocks, or null to replace a teacher in every block they have from the chosen date. */
  blockIds: number[] | null
  actions: Pick<BulkActions, 'replaceTeacher'>
  onDone: () => void
}

export function BulkReplaceDialog({ open, onOpenChange, ...rest }: BulkReplaceDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-5xl">
        <ReplaceBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

const STATUS_BADGE: Record<ReviewStatus, { tone: 'success' | 'destructive' | 'warning' | 'info'; text: string }> = {
  missing: { tone: 'warning', text: 'Ya no existe' },
  ok: { tone: 'success', text: 'Sin problemas' },
  clash: { tone: 'destructive', text: 'Choque' },
  availability: { tone: 'warning', text: 'Fuera de su disponibilidad' },
  blocked: { tone: 'warning', text: 'No se puede' },
  same: { tone: 'info', text: 'Ya lo da' },
}

function ReplaceBody({ data, blockIds, actions, onDone, onClose }: Omit<BulkReplaceDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const [date, setDate] = useState(data.referenceDate)
  const [fromCi, setFromCi] = useState('')
  const [toCi, setToCi] = useState('')
  const [toName, setToName] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  // Blocks the person (un)checked by hand; tied to the request so a new teacher, date or block list starts from the defaults.
  const [chosen, setChosen] = useState<{ forRequest: string; ids: number[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const teachers = useAcademicTeacherSearch(search, page)
  const outgoing = useMemo(
    () => teachersWithBlocks(data.blocks, data.assignmentsByBlock, date),
    [data.blocks, data.assignmentsByBlock, date],
  )
  const outgoingCi = fromCi || outgoing[0]?.teacher_ci || ''
  const outgoingItems = outgoing.map((teacher) => ({ value: teacher.teacher_ci, label: `${teacher.teacher_name} (${teacher.block_ids.length})` }))
  const ids = useMemo(
    () => blockIds ?? outgoing.find((teacher) => teacher.teacher_ci === outgoingCi)?.block_ids ?? [],
    [blockIds, outgoing, outgoingCi],
  )
  const request: BulkReplaceRequest | null = toCi && date && ids.length
    ? { effective_from: date, to_teacher_ci: toCi, block_ids: ids, dry_run: true }
    : null
  const review = useBulkReplacePreview(data.draft.id, request)
  const rows: ReviewRow[] = useMemo(() => (review.data
    ? buildReplaceReview(review.data, data.blocks, { toTeacherCi: toCi, effectiveFrom: date, assignmentsByBlock: data.assignmentsByBlock })
    : []), [review.data, data.blocks, data.assignmentsByBlock, toCi, date])
  const requestId = JSON.stringify(request)
  const checkedIds = chosen?.forRequest === requestId ? chosen.ids : defaultCheckedIds(rows)
  const counts = reviewCounts(rows)
  const allChecked = checkedIds.length === ids.length
  // The weekly load is asked again for exactly the checked blocks, so "antes → después" matches what will be applied.
  const loadRequest: BulkReplaceRequest | null = request && checkedIds.length && !allChecked
    ? { ...request, block_ids: checkedIds }
    : null
  const loadReview = useBulkReplacePreview(data.draft.id, loadRequest)
  const load = (allChecked ? review.data : loadReview.data)?.load
  const loadText = load ? loadSentence(load) : null

  const toggle = (id: number) => setChosen({
    forRequest: requestId,
    ids: checkedIds.includes(id) ? checkedIds.filter((item) => item !== id) : [...checkedIds, id],
  })

  const apply = async () => {
    setError(null)
    setBusy(true)
    try {
      await actions.replaceTeacher({
        effectiveFrom: date,
        toTeacherCi: toCi,
        toTeacherName: toName,
        blockIds: checkedIds,
        skipped: rows.filter((row) => !checkedIds.includes(row.blockId) && row.status !== 'same' && row.status !== 'missing').length,
      })
      onDone()
      onClose()
    } catch (caught) {
      setError(plannerErrorMessage(caught))
      void review.refetch()
    } finally { setBusy(false) }
  }

  const canApply = Boolean(toCi) && checkedIds.length > 0 && !busy && !review.isFetching

  return (
    <>
      <DialogHeader>
        <DialogTitle>Reemplazar docente</DialogTitle>
        <DialogDescription>
          Cambia al docente en varios bloques a la vez desde una fecha. Los cambios se aplican solo a este borrador y se pueden deshacer.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            {blockIds ? (
              <p className="rounded-md bg-muted/60 p-3 text-sm">
                Solo {blockIds.length === 1 ? 'el bloque seleccionado' : `los ${blockIds.length} bloques seleccionados`} en la grilla.
              </p>
            ) : (
              <div>
                <Label htmlFor="replace-from">Docente a reemplazar</Label>
                <Select value={outgoingCi || null} items={outgoingItems} onValueChange={(value) => setFromCi(value ?? '')}>
                  <SelectTrigger id="replace-from" className="mt-1"><SelectValue placeholder="Nadie tiene bloques en esa fecha" /></SelectTrigger>
                  <SelectPopup>
                    {outgoingItems.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                  </SelectPopup>
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="replace-date">Desde</Label>
              <Input id="replace-date" type="date" required value={date} onChange={(event) => setDate(event.target.value || data.referenceDate)} className="mt-1" />
              <p className="mt-1 text-xs text-muted-foreground">
                Antes del {formatDmy(date)} siguen con su docente actual; el historial de asignaciones se conserva.
              </p>
            </div>
            <div>
              <Label htmlFor="replace-to">Docente entrante</Label>
              <TeacherCombobox
                id="replace-to"
                teachers={teachers.data?.items ?? []}
                value={toCi}
                onChange={(ci, teacher) => { setToCi(ci); setToName(teacher?.full_name ?? '') }}
                search={search}
                onSearchChange={(value) => { setSearch(value); setPage(1) }}
                loading={teachers.isLoading}
                page={page}
                pageCount={Math.max(1, Math.ceil((teachers.data?.total ?? 0) / TEACHER_SEARCH_PAGE_SIZE))}
                onPageChange={setPage}
              />
            </div>
            {loadText && (
              <p className={cn('rounded-md bg-muted/60 p-3 text-sm', loadText.over && 'text-destructive-foreground')} aria-live="polite">{loadText.text}</p>
            )}
          </div>
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">Revisa antes de confirmar</h3>
              {rows.length > 0 && (
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {counts.ok} sin problemas · {counts.clash} con choque · {counts.availability} fuera de disponibilidad{counts.same ? ` · ${counts.same} ya lo da` : ''}
                </p>
              )}
            </div>
            {!toCi && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">Elige al docente entrante para ver qué pasa en cada bloque.</p>}
            {toCi && !ids.length && <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">No hay bloques para reemplazar en esa fecha. Cambia la fecha o el docente a reemplazar.</p>}
            {toCi && ids.length > 0 && review.isLoading && <p role="status" className="p-4 text-sm text-muted-foreground">Revisando cada bloque…</p>}
            {review.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{plannerErrorMessage(review.error)} No se pudo revisar los bloques; prueba de nuevo.</p>}
            {rows.length > 0 && (
              <ul className="max-h-96 divide-y overflow-auto rounded-lg border">
                {rows.map((row) => {
                  const badge = STATUS_BADGE[row.status]
                  return (
                    <li key={row.blockId} className={cn(row.status === 'clash' && 'bg-destructive/4')}>
                      <label className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 p-3 text-sm sm:grid-cols-[auto_8rem_minmax(0,1fr)_minmax(0,1.3fr)]">
                        <Checkbox
                          checked={checkedIds.includes(row.blockId)}
                          disabled={row.status === 'same' || row.status === 'missing'}
                          onCheckedChange={() => toggle(row.blockId)}
                          aria-label={`${row.label}, ${row.when}`}
                          className="mt-0.5"
                        />
                        <span className="font-semibold tabular-nums">{row.when}</span>
                        <span className="col-start-2 sm:col-start-auto"><b className="font-semibold">{row.label}</b>{row.block && <span className="block text-xs text-muted-foreground">{row.block.classroom.code}</span>}</span>
                        <span className="col-start-2 flex flex-col items-start gap-1 sm:col-start-auto">
                          <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
                          {row.messages.map((message) => <span key={message} className="text-xs text-muted-foreground">{message}</span>)}
                          {row.status !== 'ok' && row.status !== 'same' && row.status !== 'missing' && !checkedIds.includes(row.blockId) && <span className="text-xs text-muted-foreground">Si no lo marcas, sigue con su docente actual.</span>}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
            {toCi && checkedIds.length > 0 && (
              <p className="mt-3 text-sm font-medium">{replaceSentence({ effectiveFrom: date, teacherName: toName || 'el docente elegido', count: checkedIds.length })}</p>
            )}
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error} No se cambió nada: revisa la lista y prueba de nuevo.</p>}
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {toCi && ids.length > 0 && checkedIds.length === 0 && !review.isLoading && <span className="mr-auto text-xs text-muted-foreground">Marca al menos un bloque para continuar.</span>}
          <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
          <Button type="button" disabled={!canApply} onClick={() => void apply()}>
            {busy ? 'Reemplazando…' : checkedIds.length > 0 ? `Reemplazar en ${checkedIds.length} ${checkedIds.length === 1 ? 'bloque' : 'bloques'}` : 'Reemplazar'}
          </Button>
        </div>
      </DialogPanel>
    </>
  )
}
