// One source for how a re-enrollment request status reads in the student portal: name, color tone and icon.
// Home and the Rematrícula page both use it, so «Observada» is the same red alert everywhere. Pure: runs under node --test.

import { tEs, type Translate } from '../../i18n/student/core.ts'

export type RequestStatus = 'por_pagar' | 'pendiente' | 'realizada' | 'observada' | 'anulada'
/** Same tone names as `.rm-pill[data-tone]` / `.sph-pill[data-tone]`. */
export type RequestStatusTone = 'warn' | 'ok' | 'bad' | 'neutral'
/** lucide icon to draw: Hourglass, CircleCheckBig, TriangleAlert, Ban. */
export type RequestStatusIcon = 'hourglass' | 'check' | 'alert' | 'ban'

export interface RequestStatusView {
  status: RequestStatus
  /** «Por pagar», «En revisión», «Observada», «Realizada», «Anulada». */
  label: string
  tone: RequestStatusTone
  icon: RequestStatusIcon
  /** One sentence that explains the status. */
  hint: string
}

const STATUS_LOOK: Record<RequestStatus, { tone: RequestStatusTone; icon: RequestStatusIcon }> = {
  por_pagar: { tone: 'warn', icon: 'hourglass' },
  pendiente: { tone: 'warn', icon: 'hourglass' },
  observada: { tone: 'bad', icon: 'alert' },
  realizada: { tone: 'ok', icon: 'check' },
  anulada: { tone: 'neutral', icon: 'ban' },
}

/** Name, tone and icon of a request status, for Home and the Rematrícula page alike; a status this version does not know reads as neutral. */
export function requestStatusView(status: RequestStatus, t: Translate = tEs): RequestStatusView {
  const look = Object.hasOwn(STATUS_LOOK, status) ? STATUS_LOOK[status] : null
  if (!look) return { status, label: t('request.unknown'), tone: 'neutral', icon: 'hourglass', hint: t('flow.hint.unknown') }
  return { status, label: t(`request.${status}`), tone: look.tone, icon: look.icon, hint: t(`flow.hint.${status}`) }
}
