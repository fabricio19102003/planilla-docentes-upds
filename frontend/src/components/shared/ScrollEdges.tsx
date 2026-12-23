import { ChevronLeft, ChevronRight } from 'lucide-react'

import type { ScrollEdgeBox, ScrollEdgeState } from '@/hooks/use-scroll-edges'
import { cn } from '@/lib/utils'

/** The colour the fade starts from: the surface behind the scroll area, or a dark shadow over content that has no flat surface. */
const TONES = {
  card: 'from-card',
  background: 'from-background',
  shadow: 'from-black/20 dark:from-black/50',
} as const

/**
 * Fades at the edges of a scroll area that has more to reach, with an arrow: the cue that a wide table, board or grid scrolls
 * sideways. Place it in a `relative` parent next to the scroll area; it covers the parent's full height (or `box`, the
 * scroller's own area, from `useScrollEdges(within)`) and ignores the pointer.
 */
export function ScrollEdgeFades({ edges, box, tone = 'card' }: { edges: ScrollEdgeState; box?: ScrollEdgeBox; tone?: keyof typeof TONES }) {
  const area = box ? { top: box.top, height: box.height } : undefined
  const base = cn('pointer-events-none absolute z-20 flex w-9 items-center to-transparent', !box && 'inset-y-0', TONES[tone])
  return (
    <>
      {edges.start && (
        <span aria-hidden="true" data-scroll-edge="start" style={area} className={cn(base, 'left-0 justify-start bg-gradient-to-r')}>
          <ChevronLeft className="size-4 text-muted-foreground" />
        </span>
      )}
      {edges.end && (
        <span aria-hidden="true" data-scroll-edge="end" style={area} className={cn(base, 'right-0 justify-end bg-gradient-to-l')}>
          <ChevronRight className="size-4 text-muted-foreground" />
        </span>
      )}
    </>
  )
}
