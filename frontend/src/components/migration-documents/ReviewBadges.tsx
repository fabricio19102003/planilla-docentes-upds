import { Check, Clock, TriangleAlert, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { effectiveBadge, type BadgeIcon, type EffectiveStatus } from '@/lib/migrationReviewQueue'

const ICONS = { clock: Clock, x: X, check: Check, alert: TriangleAlert } satisfies Record<BadgeIcon, unknown>

/** The status of a document as staff read it: an approved one past its date shows «Vencido», one expiring soon «Por vencer». */
export function EffectiveBadge({ status }: { status: EffectiveStatus }) {
  const badge = effectiveBadge(status)
  const Icon = ICONS[badge.icon]
  return <Badge variant={badge.variant}><Icon aria-hidden="true" className="size-3" />{badge.label}</Badge>
}
