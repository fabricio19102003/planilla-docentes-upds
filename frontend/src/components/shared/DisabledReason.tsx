import { Info } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * Visible cause next to a disabled button (same look as the request sheet footer). Point the button to it with
 * `aria-describedby`; a `title` is not reachable by keyboard or on touch screens. Renders nothing without a reason.
 */
export function DisabledReason({ id, children, className }: { id?: string; children?: ReactNode; className?: string }) {
  if (!children) return null
  return (
    <p id={id} role="status" className={cn('flex items-start gap-1.5 text-sm text-warning-foreground', className)}>
      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />{children}
    </p>
  )
}
