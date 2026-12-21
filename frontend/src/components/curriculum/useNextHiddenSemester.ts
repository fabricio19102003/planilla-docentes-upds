import { useEffect, useState, type RefObject } from 'react'

import { firstHiddenSemester, scrollOffsetFor } from '@/lib/curriculumBoardScroll'

/** Follows the board's scroll and tells which semester starts beyond its right edge; `goTo` scrolls it into view. */
export function useNextHiddenSemester(board: RefObject<HTMLElement | null>, columnCount: number) {
  const [next, setNext] = useState<number | null>(null)

  useEffect(() => {
    const node = board.current
    if (!node) return
    const measure = () => {
      const view = node.getBoundingClientRect()
      const columns = [...node.querySelectorAll<HTMLElement>('[data-semester]')].map((column) => {
        const box = column.getBoundingClientRect()
        return { semester: Number(column.dataset.semester), left: box.left, right: box.right }
      })
      setNext(firstHiddenSemester(view, columns))
    }
    node.addEventListener('scroll', measure, { passive: true })
    // Observing fires once at once, which also takes the first measure.
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => {
      node.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [board, columnCount])

  const goTo = (semester: number) => {
    const node = board.current
    const column = node?.querySelector<HTMLElement>(`[data-semester="${semester}"]`)
    if (!node || !column) return
    const left = scrollOffsetFor(node.getBoundingClientRect(), column.getBoundingClientRect(), node.scrollLeft)
    node.scrollTo({ left, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }

  return { next, goTo }
}
