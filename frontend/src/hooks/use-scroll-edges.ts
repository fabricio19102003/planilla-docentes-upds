import { useEffect, useState } from 'react'

import { scrollEdges } from '@/lib/scrollEdges'

export interface ScrollEdgeState { start: boolean; end: boolean }

/** Which sides of a scroll area have more content, kept up to date while it scrolls, resizes or changes its children. */
export function useScrollEdges() {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [edges, setEdges] = useState<ScrollEdgeState>({ start: false, end: false })
  useEffect(() => {
    if (!node) return
    const update = () => setEdges((current) => {
      const next = scrollEdges(node)
      return current.start === next.start && current.end === next.end ? current : next
    })
    update()
    node.addEventListener('scroll', update, { passive: true })
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    const watched = new Set<Element>()
    const watch = () => {
      for (const child of [node, ...Array.from(node.children)]) {
        if (!watched.has(child)) { watched.add(child); resize?.observe(child) }
      }
      update()
    }
    watch()
    // A child added later (a column the user asked for) is measured too.
    const mutation = new MutationObserver(watch)
    mutation.observe(node, { childList: true })
    return () => {
      node.removeEventListener('scroll', update)
      resize?.disconnect()
      mutation.disconnect()
    }
  }, [node])
  return { ref: setNode, edges }
}
