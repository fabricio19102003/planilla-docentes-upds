import { useLocation, useNavigate } from 'react-router-dom'

import type { StepId } from '@/lib/documentFlow'

interface FlowEntry { step: StepId; depth: number }

/**
 * The open step lives in the history state, so the phone's back button goes one step back. `depth` counts the entries
 * pushed since the flow opened: closing leaves them all at once. The chosen files are not here (see documentDraft).
 */
export function useFlowHistory() {
  const location = useLocation()
  const navigate = useNavigate()
  const flow = (location.state as { documentFlow?: FlowEntry } | null)?.documentFlow ?? null
  const push = (step: StepId, depth: number) =>
    void navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { state: { documentFlow: { step, depth } } })
  return {
    flow,
    open: (trail: StepId[]) => trail.forEach((step, index) => push(step, index + 1)),
    go: (step: StepId) => push(step, (flow?.depth ?? 0) + 1),
    back: () => void navigate(-1),
    close: () => { if (flow) void navigate(-flow.depth) },
  }
}
