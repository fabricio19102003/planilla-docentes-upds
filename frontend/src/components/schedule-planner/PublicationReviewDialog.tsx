import { useEffect, useRef, useState } from 'react'

import { usePreviewSchedulePublication, usePublishScheduleDraft } from '@/api/hooks/useSchedulePlanner'
import { useSimulatePublicationPayroll } from '@/api/hooks/useTeacherChange'
import { ImpactTable } from '@/components/academic-management/TeacherChangeSection'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDmy, plannerErrorMessage } from '@/lib/schedulePlannerBulk'
import { publicationDiffItems } from '@/lib/schedulePlannerState'
import { apiErrorText } from '@/lib/teacherChangeState'

interface PublicationReviewDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  draftId: number | null
  effectiveFrom: string
  onEffectiveFromChange: (value: string) => void
  onPublished: (publicationId: number) => void
}

export function PublicationReviewDialog({ open, onOpenChange, ...rest }: PublicationReviewDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-2xl">
        <PublicationReviewBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

// Mounted only while the dialog is open, so the preview and the simulation start empty every time.
function PublicationReviewBody({ draftId, effectiveFrom, onEffectiveFromChange, onPublished, onClose }: Omit<PublicationReviewDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const previewPublication = usePreviewSchedulePublication(draftId)
  const simulatePayroll = useSimulatePublicationPayroll(draftId)
  const publishDraft = usePublishScheduleDraft(draftId)
  const publishConfirmRef = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (previewPublication.data?.can_publish) publishConfirmRef.current?.focus()
  }, [previewPublication.data])

  const publishReviewedDraft = async () => {
    if (!previewPublication.data) return
    setError(null)
    try {
      const publication = await publishDraft.mutateAsync({
        effectiveFrom,
        digest: previewPublication.data.digest,
      })
      onPublished(publication.id)
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Revisar publicación completa</DialogTitle>
        <DialogDescription>
          La vista previa valida y sella todo el borrador. No se publican bloques individuales.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          className="flex flex-col gap-4"
          aria-busy={previewPublication.isPending || publishDraft.isPending}
          onSubmit={(event) => {
            event.preventDefault()
            setError(null)
            previewPublication.mutate(effectiveFrom, {
              onError: (caught) => setError(plannerErrorMessage(caught)),
            })
          }}
        >
          <div>
            <Label htmlFor="publication-effective-from">Fecha efectiva</Label>
            <Input
              id="publication-effective-from"
              type="date"
              required
              autoFocus
              value={effectiveFrom}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'publication-error' : 'publication-effective-help'}
              onChange={(event) => {
                onEffectiveFromChange(event.target.value)
                previewPublication.reset()
              }}
            />
            <p id="publication-effective-help" className="mt-1 text-xs text-muted-foreground">
              Las fechas retroactivas se bloquean cuando ya existen datos operativos afectados.
            </p>
          </div>
          <Button type="submit" variant="outline" disabled={previewPublication.isPending || !effectiveFrom}>
            {previewPublication.isPending ? 'Validando…' : 'Generar vista previa vinculante'}
          </Button>
          {previewPublication.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo generar la vista previa.</p>}
          {previewPublication.data && (
            <section aria-labelledby="publication-preview-title" className="flex flex-col gap-4 rounded-lg border p-4">
              <div>
                <h3 id="publication-preview-title" className="font-semibold text-foreground">Resumen sellado</h3>
                <p className="text-sm text-muted-foreground">
                  Secuencia {previewPublication.data.sequence} · {previewPublication.data.block_count} bloques · {previewPublication.data.assignment_count} intervalos docentes
                </p>
                <p className="mt-1 break-all font-mono text-xs text-muted-foreground">Digest: {previewPublication.data.digest}</p>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {publicationDiffItems(previewPublication.data.diff).map((item) => (
                  <p key={item.key} className={`rounded p-2 ${item.className}`}>
                    {item.label}: <strong>{item.value}</strong>
                  </p>
                ))}
              </div>
              {previewPublication.data.diff.workload_changes.length > 0 && (
                <div>
                  <h4 className="text-sm font-semibold">Cambios de carga semanal</h4>
                  <ul className="mt-2 flex flex-col gap-1 text-sm">
                    {previewPublication.data.diff.workload_changes.map((item) => <li key={item.teacher_ci}>
                      {item.teacher_name}: {item.total_minutes_week > 0 ? '+' : ''}{item.total_minutes_week} min
                    </li>)}
                  </ul>
                </div>
              )}
              {previewPublication.data.blockers.length > 0 && (
                <div role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">
                  <h4 className="font-semibold">Publicación bloqueada</h4>
                  <ul className="mt-2 list-disc pl-5">
                    {previewPublication.data.blockers.map((blocker) => <li key={`${blocker.category}-${blocker.message}`}>
                      {blocker.message} ({blocker.count})
                    </li>)}
                  </ul>
                </div>
              )}
              <div role="note" className="rounded-md border border-warning/32 bg-warning/4 p-3 text-sm text-warning-foreground">
                <h4 className="font-semibold">Límite operativo</h4>
                <ul className="mt-2 list-disc pl-5">
                  {previewPublication.data.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              </div>
            </section>
          )}
          <section aria-labelledby="payroll-simulation-title" className="flex flex-col gap-2 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id="payroll-simulation-title" className="font-semibold text-foreground">Simulador de planilla</h3>
              <Button
                type="button"
                variant="outline"
                disabled={simulatePayroll.isPending || !effectiveFrom}
                onClick={() => {
                  const [year, month] = effectiveFrom.split('-').map(Number)
                  simulatePayroll.mutate({ effective_from: effectiveFrom, month, year })
                }}
              >
                {simulatePayroll.isPending ? 'Simulando…' : 'Simular planilla'}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Calcula cuánto cobraría cada docente en el mes de la fecha efectiva si publicas este borrador. No publica nada.</p>
            {simulatePayroll.isError && <p role="alert" className="text-sm text-destructive-foreground">{apiErrorText(simulatePayroll.error, 'No se pudo simular la planilla.')}</p>}
            {simulatePayroll.data && simulatePayroll.data.effective_from === effectiveFrom && (
              <>
                <p className="text-sm text-muted-foreground">Pago base de {simulatePayroll.data.month}/{simulatePayroll.data.year} (antes de descuentos por asistencia), publicando desde {formatDmy(simulatePayroll.data.effective_from)}.</p>
                <ImpactTable teachers={simulatePayroll.data.teachers} caption="Simulación de planilla por docente" />
              </>
            )}
          </section>
          {error && <p id="publication-error" role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            {previewPublication.data?.can_publish && (
              <Button
                ref={publishConfirmRef}
                type="button"
                disabled={publishDraft.isPending}
                onClick={() => void publishReviewedDraft()}
              >
                {publishDraft.isPending ? 'Publicando…' : 'Publicar borrador completo'}
              </Button>
            )}
          </div>
        </form>
      </DialogPanel>
    </>
  )
}
