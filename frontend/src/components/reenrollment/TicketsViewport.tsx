import type { ReactNode } from 'react'

import { ScrollEdgeFades } from '@/components/shared/ScrollEdges'
import { useScrollEdges } from '@/hooks/use-scroll-edges'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/**
 * Classes of a staff page whose tickets list scrolls on its own. From `lg` the page is as tall as the screen below the app
 * header (3.5rem + the 1.5rem padding of `main`, both sides), so the header, filters and metrics stay put and only the list
 * moves. A short desktop screen (`short`, up to 820px high) hides the page description and tightens the chrome so the list still
 * fits; below its minimum height the page scrolls to reach it. Below `lg` nothing changes:
 * the page scrolls as before, so there is no scroll inside a scroll on a phone.
 */
export const VIEWPORT_PAGE = 'lg:flex lg:h-[calc(100dvh-6.75rem)] lg:flex-col lg:gap-5 lg:space-y-0 short:gap-3'

/** The tab that holds the list: it takes the height left over and lets its children shrink. */
export const VIEWPORT_TAB = 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:gap-3 lg:space-y-0 lg:pt-3'

/** Minimum height of the list so it stays usable when the filters take most of a short screen. */
export const TICKETS_MIN_HEIGHT = 'lg:min-h-[16rem] short:min-h-[10rem]'

/** Header cell that stays at the top of the scrolling list; opaque (the muted token is translucent, so it sits over the card colour) so the rows pass behind it. */
export const STICKY_HEAD = 'sticky top-0 z-10 bg-card bg-[linear-gradient(var(--muted),var(--muted))] shadow-[inset_0_-1px_0_var(--border)]'

/** The table of a tickets list; its scroll container is `TicketsViewport`. */
export function TicketsTable({ className, children }: { className?: string; children: ReactNode }) {
  return <table className={cn('w-full caption-bottom text-sm', className)} data-slot="table">{children}</table>
}

/**
 * Card whose body scrolls (both ways) and whose footer, the pagination, stays visible. The scroll region is focusable so the
 * keyboard can scroll it, and rows reached with Tab scroll into view below the sticky header.
 */
export function TicketsViewport({ label, footer, className, children }: {
  label: string; footer?: ReactNode; className?: string; children: ReactNode
}) {
  const { ref, edges } = useScrollEdges()
  return (
    <Card className={cn('gap-0 overflow-hidden', TICKETS_MIN_HEIGHT, 'lg:flex-1', className)}>
      <div
        ref={ref}
        role="region"
        aria-label={label}
        tabIndex={0}
        className="scroll-pt-12 overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info/40 lg:min-h-0 lg:flex-1 lg:overscroll-contain"
      >
        {children}
      </div>
      <ScrollEdgeFades edges={edges} />
      {/* Opaque and above the fades, which run the whole height of the card. */}
      {footer != null && <div className="relative z-30 shrink-0 border-t bg-card px-4 py-3 lg:py-2">{footer}</div>}
    </Card>
  )
}
