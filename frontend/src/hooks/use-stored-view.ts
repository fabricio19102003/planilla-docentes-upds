import { useState } from 'react'

import { parseView, type InboxView } from '@/lib/reenrollmentBoard'

function read(key: string): InboxView {
  try { return parseView(window.localStorage.getItem(key)) } catch { return 'board' }
}

/** The board or table choice of a list, remembered per list; the board by default. `show` changes it for this visit only. */
export function useStoredView(key: string) {
  const [view, show] = useState<InboxView>(() => read(key))
  const choose = (next: InboxView) => {
    show(next)
    try { window.localStorage.setItem(key, next) } catch { /* the choice just is not remembered */ }
  }
  return [view, choose, show] as const
}
