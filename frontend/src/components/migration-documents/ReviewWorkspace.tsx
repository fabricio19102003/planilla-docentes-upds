import { ArrowLeft, Check, FileText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useReviewSubmission } from '@/api/hooks/useMigrationDocuments'
import { useDocumentPreview, useReviewQueue } from '@/api/hooks/useMigrationReviewQueue'
import { DecisionPanel } from '@/components/migration-documents/DecisionPanel'
import { DocumentViewer } from '@/components/migration-documents/DocumentViewer'
import { ReopenDialog } from '@/components/migration-documents/ReopenDialog'
import { ReviewQueuePane } from '@/components/migration-documents/ReviewQueuePane'
import { ReviewSettingsDialog } from '@/components/migration-documents/ReviewSettingsDialog'
import { ShortcutLegend } from '@/components/migration-documents/ShortcutLegend'
import { Button } from '@/components/ui/button'
import { ToastPrimitive, ToastProvider } from '@/components/ui/toast'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import {
  APPROVAL_FIRST_STEP,
  EXTERNAL_PDF_STEP,
  approvalDates,
  approvedToast,
  decisionProblem,
  documentSides,
  emptyQueueMessage,
  hasOptionalExpiry,
  queueLinkFromParams,
  nextItemId,
  proofDates,
  rejectedToast,
  shortcutFor,
  stepZoom,
  turn,
  type DecisionMode,
  type DocumentSide,
  type ExpiryChoice,
  type KindFilter,
  type QueueStatus,
  type ReviewQueueItem,
  type ShortcutAction,
} from '@/lib/migrationReviewQueue'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

// The decision toasts have their own provider at the top: the app's one sits at the bottom right, over «Aprobar y siguiente».
const reviewToasts = ToastPrimitive.createToastManager()

const SEARCH_DELAY_MS = 250
const CLOCK_TICK_MS = 60_000

interface Form {
  itemId: number | null
  mode: DecisionMode | null
  expiry: ExpiryChoice | null
  issuedOn: string
  reason: string
  checks: boolean[]
}

const emptyForm = (itemId: number | null): Form => ({ itemId, mode: null, expiry: null, issuedOn: '', reason: '', checks: [false, false, false] })

/** The target of a keydown as `shortcutFor` reads it (a window or document target has no tag). */
function shortcutTarget(target: EventTarget | null) {
  return target instanceof HTMLElement ? { tagName: target.tagName, type: (target as HTMLInputElement).type, isContentEditable: target.isContentEditable } : null
}

/** The review queue: the list, the viewer next to the registered data, and the decision, with keyboard shortcuts and auto-advance. */
function ReviewBoard({ view, onViewChange: setView }: ReviewWorkspaceProps) {
  // A link from a student file opens the queue on that document.
  const [params] = useSearchParams()
  const [link] = useState(() => queueLinkFromParams(params))
  const [status, setStatus] = useState<QueueStatus>(link.status)
  const [kind, setKind] = useState<KindFilter>('all')
  const [searchText, setSearchText] = useState(link.search)
  const [search, setSearch] = useState(link.search)
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<number | null>(link.selectedId)
  const [form, setForm] = useState<Form>(emptyForm(null))
  const [viewer, setViewer] = useState({ itemId: 0, zoom: 100, rotation: 0 })
  // Sides opened outside the page, as «id:side».
  const [opened, setOpened] = useState<string[]>([])
  const [reviewedCount, setReviewedCount] = useState(0)
  const [focusRequest, setFocusRequest] = useState<{ id: number; n: number } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [reopening, setReopening] = useState<ReviewQueueItem | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const queue = useReviewQueue({ status, search, page, kind })
  const review = useReviewSubmission()
  const data = queue.data
  const items = useMemo(() => data?.items ?? [], [data])
  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null
  const today = useMemo(() => getTodayInBolivia(new Date(now)), [now])
  const front = useDocumentPreview(selected?.id ?? null, selected?.content_type ?? '')
  const back = useDocumentPreview(selected?.has_back ? selected.id : null, selected?.back_content_type ?? '', 'back')
  const previews = { front, back }

  // The clock behind the waiting times and «hoy».
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  // The search waits for a pause in typing, then the list starts again from its first page.
  useEffect(() => {
    const term = searchText.trim()
    if (term === search) return
    const timer = window.setTimeout(() => {
      setSearch(term)
      setPage(1)
      setSelectedId(null)
    }, SEARCH_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [searchText, search])

  // Deciding the last document of a page leaves it empty: go back to the last page that still has documents.
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  if (data && !queue.isPlaceholderData && page > lastPage) setPage(lastPage)

  // After advancing or moving with the keyboard focus follows: the row on a desktop, the student's name when only the detail is visible.
  useEffect(() => {
    if (!focusRequest) return
    const row = document.querySelector<HTMLElement>(`[data-row-id="${focusRequest.id}"]`)
    if (row && row.offsetParent !== null) {
      row.focus()
      row.scrollIntoView({ block: 'nearest' })
    } else {
      // Only the detail is on screen (a phone): start at its top, the viewer, and leave the focus on the student's name.
      window.scrollTo({ top: 0 })
      document.querySelector<HTMLElement>('[data-detail-heading]')?.focus({ preventScroll: true })
    }
  }, [focusRequest])

  const current = form.itemId === selected?.id ? form : emptyForm(selected?.id ?? null)
  const patch = (changes: Partial<Form>) => selected && setForm({ ...current, ...changes, itemId: selected.id })
  const inReview = selected?.status === 'en_revision'
  const viewerState = selected && viewer.itemId === selected.id ? viewer : { itemId: selected?.id ?? 0, zoom: 100, rotation: 0 }
  const adjustViewer = (changes: Partial<typeof viewer>) => setViewer({ ...viewerState, ...changes })
  const sides: DocumentSide[] = selected ? documentSides(selected) : ['front']
  const canAdjustImage = sides.some((side) => previews[side].status === 'ready' && previews[side].kind === 'image')

  // Approving needs every side seen: drawn here, or opened outside when this browser cannot draw a PDF.
  const unseen = sides.filter((side) => previews[side].status !== 'ready' && !(previews[side].status === 'external' && opened.includes(`${selected?.id}:${side}`)))
  const previewBlocked = unseen.length > 0
  const previewHint = unseen.some((side) => previews[side].status === 'failed') ? APPROVAL_FIRST_STEP
    : unseen.some((side) => previews[side].status === 'external') ? EXTERNAL_PDF_STEP : null
  const validityDays = data?.proof_validity_days ?? 0
  const proof = selected ? proofDates(selected, current.issuedOn, validityDays) : undefined
  const optionalExpiry = selected ? hasOptionalExpiry(selected.alternative) : false
  const problem = decisionProblem({ mode: current.mode, expiry: current.expiry, reason: current.reason, today, previewBlocked, proof, optionalExpiry })
  const nextId = selected ? nextItemId(items, selected.id) : null
  const nextItem = items.find((item) => item.id === nextId) ?? null

  const focusOn = (id: number) => setFocusRequest((previous) => ({ id, n: (previous?.n ?? 0) + 1 }))
  const choose = (id: number, { focus = false, openDetail = false } = {}) => {
    setSelectedId(id)
    if (openDetail) {
      setView('detail')
      window.scrollTo({ top: 0 })
    }
    if (focus || openDetail) focusOn(id)
  }
  const move = (direction: 1 | -1) => {
    if (items.length === 0) return
    const index = items.findIndex((item) => item.id === selected?.id)
    const target = index === -1 ? (direction > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, index + direction))
    choose(items[target].id, { focus: true })
  }
  const changeStatus = (next: QueueStatus) => {
    setStatus(next)
    setPage(1)
    setSelectedId(null)
  }
  const changeKind = (next: KindFilter) => {
    setKind(next)
    setPage(1)
    setSelectedId(null)
  }
  const setMode = (mode: DecisionMode) => {
    if (!inReview || (mode === 'approve' && previewBlocked)) return
    patch({ mode })
  }

  const submit = () => {
    if (!selected || !inReview || problem !== null || review.isPending) return
    const name = selected.student.full_name
    const advanceTo = nextItem
    const input = current.mode === 'approve'
      ? { id: selected.id, action: 'approve' as const, ...approvalDates({ alternative: selected.alternative, expiry: current.expiry, issuedOn: current.issuedOn, today }) }
      : { id: selected.id, action: 'reject' as const, reason: current.reason }
    review.mutate(input, {
      onSuccess: (saved) => {
        setReviewedCount((count) => count + 1)
        setSelectedId(advanceTo?.id ?? null)
        const next = advanceTo?.student.full_name ?? null
        if (input.action === 'approve') reviewToasts.add({ type: 'success', timeout: 6000, ...approvedToast(name, saved.expires_on, next) })
        else reviewToasts.add({ type: 'info', timeout: 6000, ...rejectedToast(name, next) })
        if (advanceTo) focusOn(advanceTo.id)
        else setView('list')
      },
    })
  }

  const reopened = (item: ReviewQueueItem) => {
    const advanceTo = nextItemId(items, item.id)
    setReopening(null)
    setSelectedId(advanceTo)
    reviewToasts.add({ type: 'info', timeout: 6000, title: `Revisión de ${item.student.full_name} reabierta`, description: 'Quedó en «En revisión» con un ticket.' })
    if (advanceTo === null) setView('list')
  }

  const run = (action: ShortcutAction, event: KeyboardEvent) => {
    switch (action) {
      case 'next': return move(1)
      case 'prev': return move(-1)
      case 'approve': return setMode('approve')
      case 'reject': return setMode('reject')
      case 'submit':
        event.preventDefault()
        return submit()
      case 'cancel':
        if (current.mode) {
          patch({ mode: null })
          if (selected) focusOn(selected.id)
        } else if (document.activeElement === searchRef.current) searchRef.current?.blur()
        return
      case 'zoomIn': return canAdjustImage ? adjustViewer({ zoom: stepZoom(viewerState.zoom, 1) }) : undefined
      case 'zoomOut': return canAdjustImage ? adjustViewer({ zoom: stepZoom(viewerState.zoom, -1) }) : undefined
      case 'zoomFit': return canAdjustImage ? adjustViewer({ zoom: 100 }) : undefined
      case 'rotateLeft': return canAdjustImage ? adjustViewer({ rotation: turn(viewerState.rotation, -1) }) : undefined
      case 'rotateRight': return canAdjustImage ? adjustViewer({ rotation: turn(viewerState.rotation, 1) }) : undefined
      case 'search':
        event.preventDefault()
        return searchRef.current?.focus()
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || reopening !== null || settingsOpen) return
      if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target instanceof HTMLElement && event.target.closest('[data-row-id]')) {
        event.preventDefault()
        move(event.key === 'ArrowDown' ? 1 : -1)
        return
      }
      const action = shortcutFor({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, target: shortcutTarget(event.target) })
      if (!action) return
      // The key is the shortcut, not text: «r» must not be typed into the reason field it has just focused.
      if (action !== 'cancel') event.preventDefault()
      run(action, event)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  const emptyForStage = data && items.length === 0
  const stageMessage = emptyQueueMessage(status, { search, reviewedCount })
  const upToDate = emptyForStage && status === 'en_revision' && search === ''

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <ReviewQueuePane
          className={cn('lg:h-full max-lg:min-h-[60dvh]', view === 'detail' && 'max-lg:hidden')}
          status={status}
          onStatusChange={changeStatus}
          kind={kind}
          onKindChange={changeKind}
          searchText={searchText}
          onSearchChange={setSearchText}
          searchRef={searchRef}
          data={data}
          isPending={queue.isPending}
          error={queue.error}
          onRetry={() => void queue.refetch()}
          selectedId={selected?.id ?? null}
          onSelect={(id) => choose(id, { openDetail: true })}
          page={page}
          onPage={(next) => { setPage(next); setSelectedId(null) }}
          reviewedCount={reviewedCount}
          onOpenSettings={() => setSettingsOpen(true)}
          today={today}
          now={now}
        />

        <div className={cn('lg:@container lg:min-h-0 lg:min-w-0', view === 'list' && 'max-lg:hidden')}>
          <div className="mb-3 flex items-center gap-2 lg:hidden">
            <Button variant="outline" onClick={() => { setView('list'); if (selected) focusOn(selected.id) }}><ArrowLeft aria-hidden="true" />Bandeja</Button>
            <b className="truncate">{selected?.student.full_name}</b>
          </div>
          {/* Stacked, each row takes its content: a stretched-to-fit row would squash the decision panel to nothing. */}
          <div className="grid auto-rows-max gap-3 lg:h-full lg:overflow-y-auto @3xl:grid-cols-[minmax(0,1fr)_20rem] @3xl:grid-rows-[minmax(0,1fr)]">
            {selected ? (
              <>
                <section aria-label="Vista del documento" className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card shadow-xs/5 @max-3xl:h-[min(36rem,72dvh)] @3xl:h-full">
                  <DocumentViewer
                    item={selected}
                    previews={previews}
                    zoom={viewerState.zoom}
                    rotation={viewerState.rotation}
                    onZoom={(direction) => adjustViewer({ zoom: stepZoom(viewerState.zoom, direction) })}
                    onZoomFit={() => adjustViewer({ zoom: 100 })}
                    onRotate={(direction) => adjustViewer({ rotation: turn(viewerState.rotation, direction) })}
                    onOpened={(side) => setOpened((current) => [...current, `${selected.id}:${side}`])}
                  />
                </section>
                <DecisionPanel
                  item={selected}
                  mode={current.mode}
                  onModeChange={setMode}
                  expiry={current.expiry}
                  onExpiryChange={(expiry) => patch({ expiry })}
                  issuedOn={current.issuedOn}
                  onIssuedOnChange={(issuedOn) => patch({ issuedOn })}
                  validityDays={validityDays}
                  onReopen={() => setReopening(selected)}
                  reason={current.reason}
                  onReasonChange={(reason) => patch({ reason })}
                  checks={current.checks}
                  onCheck={(index, checked) => patch({ checks: current.checks.map((value, i) => (i === index ? checked : value)) })}
                  today={today}
                  previewBlocked={previewBlocked}
                  previewHint={previewHint}
                  pending={review.isPending}
                  error={review.isError && review.variables.id === selected.id ? apiErrorMessage(review.error, 'No se pudo guardar la revisión.') : null}
                  nextName={nextItem?.student.full_name ?? null}
                  onSubmit={submit}
                  onSkip={() => move(1)}
                  className="@3xl:h-full"
                />
              </>
            ) : (
              <section aria-label="Vista del documento" className="grid min-h-72 place-items-center rounded-2xl border bg-card p-6 text-center shadow-xs/5 @3xl:col-span-2">
                <div className="grid max-w-xs justify-items-center gap-2">
                  <span aria-hidden="true" className="grid size-11 place-items-center rounded-xl bg-primary/10 text-tone-primary-foreground">
                    {upToDate ? <Check className="size-5" /> : <FileText className="size-5" />}
                  </span>
                  <h3 className="m-0 text-lg font-semibold">{upToDate ? stageMessage.title : emptyForStage ? stageMessage.title : 'Nada para mostrar'}</h3>
                  <p className="m-0 text-sm text-muted-foreground">
                    {upToDate
                      ? 'No quedan documentos en revisión. Los rechazados y aprobados se consultan en los otros filtros.'
                      : emptyForStage ? stageMessage.text : 'Selecciona un documento de la bandeja para verlo aquí.'}
                  </p>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
      <ShortcutLegend />
      <ReopenDialog item={reopening} onClose={() => setReopening(null)} onReopened={reopened} />
      <ReviewSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => reviewToasts.add({ type: 'success', timeout: 6000, title: 'Configuración guardada' })}
      />
    </div>
  )
}

export type ReviewView = 'list' | 'detail'

export interface ReviewWorkspaceProps {
  /** On a phone the queue and the detail take turns; the page owns it to hide its own header while the detail is open. */
  view: ReviewView
  onViewChange: (view: ReviewView) => void
}

export function ReviewWorkspace(props: ReviewWorkspaceProps) {
  return (
    <ToastProvider position="top-center" toastManager={reviewToasts}>
      <ReviewBoard {...props} />
    </ToastProvider>
  )
}
