export interface ScrollMetrics {
  scrollLeft: number
  clientWidth: number
  scrollWidth: number
}

export interface ScrollEdges {
  /** There is more content to the left of the view. */
  start: boolean
  /** There is more content to the right of the view. */
  end: boolean
}

/** Which sides of a horizontal scroller still hide content; a pixel of rounding is not content. */
export function scrollEdges({ scrollLeft, clientWidth, scrollWidth }: ScrollMetrics, tolerance = 1): ScrollEdges {
  return {
    start: scrollLeft > tolerance,
    end: scrollLeft + clientWidth < scrollWidth - tolerance,
  }
}
