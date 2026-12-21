import { useEffect, useRef, useState, type ReactNode } from 'react'

import { scrollEdges, type ScrollEdges } from '@/lib/scrollEdges'
import { cn } from '@/lib/utils'

/** The scroller a shadow follows: a coss `Table` container, or anything marked `data-scroll-shadow`. */
const SCROLLER = '[data-slot="table-container"], [data-scroll-shadow]'

interface Overlay extends ScrollEdges {
  top: number
  height: number
}

const NONE: Overlay = { start: false, end: false, top: 0, height: 0 }

/**
 * Shades the left and right edge of the horizontally scrolling table or grid inside it while there is more content that
 * way, so a table cut off at the edge of a phone reads as scrollable.
 */
export function ScrollShadow({ children, className }: { children: ReactNode; className?: string }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const [overlay, setOverlay] = useState<Overlay>(NONE)

  useEffect(() => {
    const node = wrapper.current
    if (!node) return
    let scroller: HTMLElement | null = null
    const resize = new ResizeObserver(() => measure())

    function measure() {
      if (!scroller) return setOverlay(NONE)
      const edges = scrollEdges(scroller)
      setOverlay((current) => {
        const top = scroller!.getBoundingClientRect().top - node!.getBoundingClientRect().top
        const next = { ...edges, top, height: scroller!.clientHeight }
        return current.start === next.start && current.end === next.end && current.top === next.top && current.height === next.height ? current : next
      })
    }
    function attach() {
      const found = node!.querySelector<HTMLElement>(SCROLLER)
      if (found === scroller) return
      scroller?.removeEventListener('scroll', measure)
      resize.disconnect()
      scroller = found
      if (scroller) {
        scroller.addEventListener('scroll', measure, { passive: true })
        resize.observe(scroller)
        if (scroller.firstElementChild) resize.observe(scroller.firstElementChild)
      }
      measure()
    }

    // The table is often rendered after its data arrives: keep looking until it is there.
    const mutations = new MutationObserver(attach)
    mutations.observe(node, { childList: true, subtree: true })
    attach()
    return () => {
      mutations.disconnect()
      resize.disconnect()
      scroller?.removeEventListener('scroll', measure)
    }
  }, [])

  const shadow = 'pointer-events-none absolute z-10 w-5 from-black/20 to-transparent dark:from-black/50'
  return (
    <div ref={wrapper} className={cn('relative', className)}>
      {children}
      <span
        aria-hidden="true"
        data-scroll-edge="start"
        hidden={!overlay.start}
        className={cn(shadow, 'left-0 bg-gradient-to-r')}
        style={{ top: overlay.top, height: overlay.height }}
      />
      <span
        aria-hidden="true"
        data-scroll-edge="end"
        hidden={!overlay.end}
        className={cn(shadow, 'right-0 bg-gradient-to-l')}
        style={{ top: overlay.top, height: overlay.height }}
      />
    </div>
  )
}
