// One source for how a re-enrollment request status reads in the student portal: name, color tone and icon.
// Home and the Rematrícula page both use it, so «Observada» is the same red alert everywhere. Pure: runs under node --test.

import { tEs, type Translate } from '../../i18n/student/core.ts'

export type RequestStatus = 'pendiente' | 'realizada' | 'observada' | 'anulada'
/** Same tone names as `.rm-pill[data-tone]` / `.sph-pill[data-tone]`. */
export type RequestStatusTone = 'warn' | 'ok' | 'bad' | 'neutral'
/** lucide icon to draw: Hourglass, CircleCheckBig, TriangleAlert, Ban. */
export type RequestStatusIcon = 'hourglass' | 'check' | 'alert' | 'ban'

export interface RequestStatusView {
  status: RequestStatus
  /** «En revisión», «Observada», «Realizada», «Anulada». */
  label: string
  tone: RequestStatusTone
  icon: RequestStatusIcon
  /** One sentence that explains the status. */
  hint: string
}

const STATUS_LOOK: Record<RequestStatus, { tone: RequestStatusTone; icon: RequestStatusIcon }> = {
  pendiente: { tone: 'warn', icon: 'hourglass' },
  observada: { tone: 'bad', icon: 'alert' },
  realizada: { tone: 'ok', icon: 'check' },
  anulada: { tone: 'neutral', icon: 'ban' },
}

/** Name, tone and icon of a request status, for Home and the Rematrícula page alike. */
export function requestStatusView(status: RequestStatus, t: Translate = tEs): RequestStatusView {
  const look = STATUS_LOOK[status]
  return { status, label: t(`request.${status}`), tone: look.tone, icon: look.icon, hint: t(`flow.hint.${status}`) }
}
