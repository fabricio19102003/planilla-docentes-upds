import { ChevronLeft, ChevronRight } from 'lucide-react'

import type { ScrollEdgeState } from '@/hooks/use-scroll-edges'
import { cn } from '@/lib/utils'

const TONES = { card: 'from-card', background: 'from-background' } as const

/**
 * Fades at the edges of a scroll area that has more to reach, with an arrow: the cue that a wide table or board scrolls
 * sideways. Place it in a `relative` parent next to the scroll area; it covers the parent's full height and ignores the pointer.
 */
export function ScrollEdgeFades({ edges, tone = 'card' }: { edges: ScrollEdgeState; tone?: keyof typeof TONES }) {
  return (
    <>
      {edges.start && (
        <span aria-hidden="true" data-scroll-edge="start"
          className={cn('pointer-events-none absolute inset-y-0 left-0 z-20 flex w-9 items-center justify-start bg-gradient-to-r to-transparent', TONES[tone])}>
          <ChevronLeft className="size-4 text-muted-foreground" />
        </span>
      )}
      {edges.end && (
        <span aria-hidden="true" data-scroll-edge="end"
          className={cn('pointer-events-none absolute inset-y-0 right-0 z-20 flex w-9 items-center justify-end bg-gradient-to-l to-transparent', TONES[tone])}>
          <ChevronRight className="size-4 text-muted-foreground" />
        </span>
      )}
    </>
  )
}
