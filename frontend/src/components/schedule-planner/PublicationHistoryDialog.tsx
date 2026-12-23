import { useState } from 'react'

import { useCloneSchedulePublication, useSchedulePublications } from '@/api/hooks/useSchedulePlanner'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatDateInBolivia } from '@/lib/boliviaDates'
import { blockCountLabel, publishedBlockWhen } from '@/lib/publicationHistory'
import { plannerErrorMessage } from '@/lib/schedulePlannerBulk'

interface PublicationHistoryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedPublicationId: number | null
  onSelectPublication: (id: number) => void
  /** Called with the new editable draft created from a publication. */
  onCloned: (draftId: number) => void
}

export function PublicationHistoryDialog({ open, onOpenChange, ...rest }: PublicationHistoryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-3xl">
        <PublicationHistoryBody {...rest} onClose={() => onOpenChange(false)} />
      </DialogPopup>
    </Dialog>
  )
}

function PublicationHistoryBody({ selectedPublicationId, onSelectPublication, onCloned, onClose }: Omit<PublicationHistoryDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const publications = useSchedulePublications()
  const clonePublication = useCloneSchedulePublication()
  const [cloneName, setCloneName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const selectedPublication = publications.data?.find(
    (publication) => publication.id === selectedPublicationId,
  ) ?? publications.data?.[0] ?? null

  const cloneSelectedPublication = async () => {
    if (!selectedPublication) return
    setError(null)
    try {
      const draft = await clonePublication.mutateAsync({
        publicationId: selectedPublication.id, name: cloneName,
      })
      onCloned(draft.id)
      onClose()
    } catch (caught) { setError(plannerErrorMessage(caught)) }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Historial de publicaciones</DialogTitle>
        <DialogDescription>Las revisiones publicadas son inmutables.</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {publications.isLoading && <p role="status" className="rounded-md bg-muted/40 p-3 text-sm">Cargando publicaciones…</p>}
        {publications.isError && <p role="alert" className="rounded-md border border-destructive/32 bg-destructive/4 p-3 text-sm text-destructive-foreground">No se pudo cargar el historial.</p>}
        {!publications.isLoading && !publications.isError && !publications.data?.length && (
          <p className="rounded-md bg-muted/40 p-4 text-sm text-muted-foreground">Todavía no existen publicaciones.</p>
        )}
        {publications.data && publications.data.length > 0 && (
          <div className="grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
            <nav aria-label="Revisiones publicadas">
              <ul className="flex flex-col gap-2">
                {publications.data.map((publication) => <li key={publication.id}>
                  <button
                    type="button"
                    aria-pressed={selectedPublication?.id === publication.id}
                    onClick={() => onSelectPublication(publication.id)}
                    className="w-full rounded-md border p-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/32 aria-pressed:border-info/32 aria-pressed:bg-info/4"
                  >
                    <span className="block font-semibold">{publication.academic_period}</span>
                    <span className="text-muted-foreground">{formatDateInBolivia(publication.effective_from)} · Rev. {publication.sequence}</span>
                  </button>
                </li>)}
              </ul>
            </nav>
            {selectedPublication && (
              <section aria-labelledby="publication-detail-title" className="rounded-lg border p-4">
                <h3 id="publication-detail-title" className="font-semibold">Detalle inmutable</h3>
                <p className="mt-1 text-sm text-muted-foreground">{blockCountLabel(selectedPublication.blocks.length)}</p>
                <Collapsible key={selectedPublication.id} className="mt-1">
                  <CollapsibleTrigger className="text-xs font-medium text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    Ver detalles técnicos
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <dl className="mt-2 space-y-1 text-xs text-muted-foreground">
                      <div><dt className="inline">Borrador de origen: </dt><dd className="inline">#{selectedPublication.source_draft_id}</dd></div>
                      <div><dt>Huella del contenido</dt><dd className="break-all font-mono">{selectedPublication.content_digest}</dd></div>
                    </dl>
                  </CollapsiblePanel>
                </Collapsible>
                <ul className="mt-4 flex max-h-56 flex-col gap-2 overflow-y-auto">
                  {selectedPublication.blocks.map((block) => <li key={block.id} className="rounded-md bg-muted/40 p-3 text-sm">
                    <p className="font-semibold">{block.subject_code} · {block.group_code}</p>
                    <p>{publishedBlockWhen(block)} · {block.classroom_code}</p>
                    <p className="text-muted-foreground">{block.assignments.map((item) => item.teacher_name).join(' → ')}</p>
                  </li>)}
                </ul>
                <div className="mt-4">
                  <Label htmlFor="clone-publication-name">Nombre del nuevo borrador</Label>
                  <Input
                    id="clone-publication-name"
                    required
                    maxLength={120}
                    value={cloneName}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'clone-error' : undefined}
                    onChange={(event) => setCloneName(event.target.value)}
                  />
                  {error && <p id="clone-error" role="alert" className="mt-2 text-sm text-destructive-foreground">{error}</p>}
                  <Button className="mt-3" type="button" disabled={!cloneName.trim() || clonePublication.isPending} onClick={() => void cloneSelectedPublication()}>
                    {clonePublication.isPending ? 'Clonando…' : 'Clonar como borrador editable'}
                  </Button>
                </div>
              </section>
            )}
          </div>
        )}
      </DialogPanel>
    </>
  )
}
