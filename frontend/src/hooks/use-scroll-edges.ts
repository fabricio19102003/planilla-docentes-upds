import { useEffect, useState } from 'react'

import { scrollEdges } from '@/lib/scrollEdges'

export interface ScrollEdgeState { start: boolean; end: boolean }
/** Where the scroller sits inside the element that holds the fades (when that element is not the scroller itself). */
export interface ScrollEdgeBox { top: number; height: number }

interface Measure extends ScrollEdgeState, ScrollEdgeBox {}

const NONE: Measure = { start: false, end: false, top: 0, height: 0 }

/**
 * Which sides of a scroll area have more content, kept up to date while it scrolls, resizes or changes its children.
 * Without `within` the element that gets `ref` is the scroller. With `within` (a selector) `ref` goes on a wrapper and the
 * scroller is the descendant that matches, looked up again as the page renders (a table often arrives with its data); `box`
 * then says where that scroller sits so the fades cover only it.
 */
export function useScrollEdges(within?: string) {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const [measure, setMeasure] = useState<Measure>(NONE)
  useEffect(() => {
    if (!node) return
    const host = node
    let scroller: HTMLElement | null = null
    const watched = new Set<Element>()
    const update = () => setMeasure((current) => {
      let next = NONE
      if (scroller) {
        const edges = scrollEdges(scroller)
        const top = within ? scroller.getBoundingClientRect().top - host.getBoundingClientRect().top : 0
        next = { ...edges, top, height: within ? scroller.clientHeight : 0 }
      }
      return current.start === next.start && current.end === next.end && current.top === next.top && current.height === next.height ? current : next
    })
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    const watch = () => {
      const found = within ? host.querySelector<HTMLElement>(within) : host
      if (found !== scroller) {
        scroller?.removeEventListener('scroll', update)
        resize?.disconnect()
        watched.clear()
        scroller = found
        scroller?.addEventListener('scroll', update, { passive: true })
      }
      if (scroller) {
        for (const child of [scroller, ...Array.from(scroller.children)]) {
          if (!watched.has(child)) { watched.add(child); resize?.observe(child) }
        }
      }
      update()
    }
    watch()
    // A child added later (a column the user asked for, a table that arrives with its data) is measured too.
    const mutation = new MutationObserver(watch)
    mutation.observe(host, { childList: true, subtree: Boolean(within) })
    return () => {
      scroller?.removeEventListener('scroll', update)
      resize?.disconnect()
      mutation.disconnect()
    }
  }, [node, within])
  const { start, end, top, height } = measure
  return { ref: setNode, edges: { start, end }, box: within ? { top, height } : undefined }
}
