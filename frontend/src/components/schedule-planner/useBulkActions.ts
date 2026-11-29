import { useBatchScheduleBlocks, useBulkReplaceAssignments, useBulkRevertAssignments } from '@/api/hooks/useSchedulePlanner'
import { toastManager } from '@/components/ui/toast'
import {
  buildBatchFromPreviews,
  copiesWithoutTeacher,
  copyBatch,
  copyDayLabel,
  copyToastTitle,
  describeMove,
  inverseBatch,
  inverseReplace,
  moveNote,
  replaceSentence,
  undoClassroomSentence,
  undoCopySentence,
  undoFailureMessage,
  undoMoveSentence,
  undoReplaceSentence,
} from '@/lib/schedulePlannerBulk'
import type { BlockPreview, CopyEntry } from '@/lib/schedulePlannerBulk'
import { assignmentForReferenceDate } from '@/lib/schedulePlannerState'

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

  // The confirmation says what was undone in its own words; repeating the original sentence would read as the opposite.
  const runUndo = async (undo: () => Promise<unknown>, undone: string) => {
    try {
      await undo()
      toastManager.add({ type: 'success', title: undone, timeout: 5000 })
    } catch (caught) {
      toastManager.add({ type: 'error', title: 'No se pudo deshacer', description: undoFailureMessage(caught), timeout: 10000 })
    }
  }

  const notify = (title: string, description: string | undefined, undo: (() => Promise<unknown>) | null, undone: string) => {
    const id = toastManager.add({
      type: 'success',
      title,
      description,
      timeout: UNDO_TOAST_MS,
      actionProps: undo ? { children: 'Deshacer', onClick: () => { toastManager.close(id); void runUndo(undo, undone) } } : undefined,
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
      notify(describeMove(changed, data.blocks), moveNote(changed, data.blocks), inverse && (() => batch.mutateAsync(inverse)), undoMoveSentence(changed, data.blocks))
    },

    async changeClassroom(previews: BlockPreview[], classroomCode: string) {
      if (!data) throw new Error(NO_DRAFT)
      const request = buildBatchFromPreviews(previews.filter((preview) => preview.changed), data.blocks, data.referenceDate)
      if (!request.updates.length) return
      const result = await batch.mutateAsync(request)
      const inverse = inverseBatch(request, result, data.blocks)
      const count = request.updates.length
      const changed = data.blocks.filter((block) => request.updates.some((update) => update.id === block.id))
      notify(
        `${classroomCode} asignada a ${count === 1 ? '1 bloque' : `${count} bloques`}.`, undefined,
        inverse && (() => batch.mutateAsync(inverse)), undoClassroomSentence(changed),
      )
    },

    /**
     * Creates the copies (already checked by the dry run). `description` says per day what was and was not created;
     * `withoutTeacher` are the reasons of the copies the dialog already knew would be made without their teacher.
     */
    async copyBlocks(entries: CopyEntry[], description: string | undefined, withoutTeacher: string[] = []) {
      if (!data) throw new Error(NO_DRAFT)
      const request = copyBatch(entries, data.referenceDate, false)
      const result = await batch.mutateAsync(request)
      const inverse = inverseBatch(request, result, data.blocks)
      // The server may still leave a copy without its teacher (something changed since the check): say so too.
      const late = copiesWithoutTeacher(entries, result)
      const details = [description, late.length ? `Sin docente: ${late.map((item) => `${copyDayLabel(item.entry)} (${item.reason})`).join('; ')}.` : '']
      notify(
        copyToastTitle(entries.length, [...withoutTeacher, ...late.map((item) => item.reason)]),
        details.filter(Boolean).join(' ') || undefined,
        inverse && (() => batch.mutateAsync(inverse)),
        undoCopySentence(entries.length),
      )
    },

    /** Replaces the teacher in the chosen blocks from a date, in one transaction. */
    async replaceTeacher(options: { effectiveFrom: string; toTeacherCi: string; toTeacherName: string; blockIds: number[]; skipped: number }) {
      const result = await replace.mutateAsync({
        effective_from: options.effectiveFrom, to_teacher_ci: options.toTeacherCi, block_ids: options.blockIds, dry_run: false,
      })
      const inverse = inverseReplace(result)
      const previousTeachers = options.blockIds.flatMap((id) => {
        const before = assignmentForReferenceDate(data?.assignmentsByBlock[id] ?? [], options.effectiveFrom)
        return before ? [before.teacher_name] : []
      })
      const skipped = options.skipped === 1 ? '1 bloque con problemas quedó sin cambios.' : `${options.skipped} bloques con problemas quedaron sin cambios.`
      notify(
        replaceSentence({ effectiveFrom: options.effectiveFrom, teacherName: options.toTeacherName, count: options.blockIds.length }),
        options.skipped ? skipped : undefined,
        inverse && (() => revert.mutateAsync(inverse)),
        undoReplaceSentence(options.blockIds.length, previousTeachers),
      )
    },
  }
}

export type BulkActions = ReturnType<typeof useBulkActions>
