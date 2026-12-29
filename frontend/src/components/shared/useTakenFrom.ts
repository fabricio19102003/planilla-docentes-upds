import { toastManager } from '@/components/ui/toast'
import { useAuth } from '@/context/AuthContext'
import { takenFromNote } from '@/lib/reenrollmentBoard'
import type { Assignee } from '@/lib/reenrollmentState'

/** Who had the ticket an action just took: `note` to add to a board's message, `tell` to say it on its own. Call both
 * with the assignee the screen showed before the action. */
export function useTakenFrom() {
  const userId = useAuth().user?.id
  const note = (previous: Assignee | null | undefined, freed = false) => takenFromNote(previous, { userId, freed })
  return {
    note,
    tell: (previous: Assignee | null | undefined) => {
      const title = note(previous)
      if (title) toastManager.add({ type: 'info', title, timeout: 8000 })
    },
  }
}
