import { useBatchScheduleBlocks, useBulkReplaceAssignments, useBulkRevertAssignments } from '@/api/hooks/useSchedulePlanner'
import { toastManager } from '@/components/ui/toast'
import {
  buildBatchFromPreviews,
  copyBatch,
  describeMove,
  inverseBatch,
  inverseReplace,
  moveNote,
  plannerErrorMessage,
  replaceSentence,
} from '@/lib/schedulePlannerBulk'
import type { BlockPreview, CopyEntry } from '@/lib/schedulePlannerBulk'

import { UNDO_TOAST_MS } from './plannerUi'
import type { PlannerData } from './plannerUi'

const NO_DRAFT = 'Elegí un borrador para continuar.'

/**
 * Every bulk change goes through here: one request (all or nothing), then a toast that says what happened
 * and offers "Deshacer" for UNDO_TOAST_MS. Each function throws the server's own message when it is refused,
 * so the caller can show it where the person is looking (a dialog, or the page after a drop).
 */
export function useBulkActions(data: PlannerData | null) {
  const draftId = data?.draft.id ?? null
  const batch = useBatchScheduleBlocks(draftId)
  const replace = useBulkReplaceAssignments(draftId)
  const revert = useBulkRevertAssignments(draftId)

  const runUndo = async (undo: () => Promise<unknown>, what: string) => {
    try {
      await undo()
      toastManager.add({ type: 'success', title: 'Deshiciste el cambio', description: what, timeout: 5000 })
    } catch (caught) {
      toastManager.add({
        type: 'error',
        title: 'No se pudo deshacer',
        description: `${plannerErrorMessage(caught)} El cambio sigue aplicado: revisá el horario y corregilo a mano.`,
        timeout: 10000,
      })
    }
  }

  const notify = (title: string, description: string | undefined, undo: (() => Promise<unknown>) | null) => {
    const id = toastManager.add({
      type: 'success',
      title,
      description,
      timeout: UNDO_TOAST_MS,
      actionProps: undo ? { children: 'Deshacer', onClick: () => { toastManager.close(id); void runUndo(undo, title) } } : undefined,
    })
  }

  return {
    busy: batch.isPending || replace.isPending || revert.isPending,

    /** Moves or resizes blocks (drag, resize handle or the Mover dialog). */
    async moveBlocks(previews: BlockPreview[]) {
      if (!data) throw new Error(NO_DRAFT)
      const changed = previews.filter((preview) => preview.changed)
      const request = buildBatchFromPreviews(changed, data.blocks, data.referenceDate)
      if (!request.updates.length) return
      const result = await batch.mutateAsync(request)
      const inverse = inverseBatch(request, result, data.blocks)
      notify(describeMove(changed, data.blocks), moveNote(changed, data.blocks), inverse && (() => batch.mutateAsync(inverse)))
    },

    async changeClassroom(previews: BlockPreview[], classroomCode: string) {
      if (!data) throw new Error(NO_DRAFT)
      const request = buildBatchFromPreviews(previews.filter((preview) => preview.changed), data.blocks, data.referenceDate)
      if (!request.updates.length) return
      const result = await batch.mutateAsync(request)
      const inverse = inverseBatch(request, result, data.blocks)
      const count = request.updates.length
      notify(`${classroomCode} asignada a ${count === 1 ? '1 bloque' : `${count} bloques`}.`, undefined, inverse && (() => batch.mutateAsync(inverse)))
    },

    /** Creates the copies (already checked by the dry run). `description` says per day what was and was not created. */
    async copyBlocks(entries: CopyEntry[], description: string | undefined) {
      if (!data) throw new Error(NO_DRAFT)
      const request = copyBatch(entries, data.referenceDate, false)
      const result = await batch.mutateAsync(request)
      const inverse = inverseBatch(request, result, data.blocks)
      notify(entries.length === 1 ? 'Se creó 1 copia.' : `Se crearon ${entries.length} copias.`, description, inverse && (() => batch.mutateAsync(inverse)))
    },

    /** Replaces the teacher in the chosen blocks from a date, in one transaction. */
    async replaceTeacher(options: { effectiveFrom: string; toTeacherCi: string; toTeacherName: string; blockIds: number[]; skipped: number }) {
      const result = await replace.mutateAsync({
        effective_from: options.effectiveFrom, to_teacher_ci: options.toTeacherCi, block_ids: options.blockIds, dry_run: false,
      })
      const inverse = inverseReplace(result)
      const skipped = options.skipped === 1 ? '1 bloque con problemas quedó sin cambios.' : `${options.skipped} bloques con problemas quedaron sin cambios.`
      notify(
        replaceSentence({ effectiveFrom: options.effectiveFrom, teacherName: options.toTeacherName, count: options.blockIds.length }),
        options.skipped ? skipped : undefined,
        inverse && (() => revert.mutateAsync(inverse)),
      )
    },
  }
}

export type BulkActions = ReturnType<typeof useBulkActions>
