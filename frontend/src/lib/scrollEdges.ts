export interface ScrollMetrics {
  scrollLeft: number
  clientWidth: number
  scrollWidth: number
}

export interface ScrollEdges {
  /** There is more content before the start of the view (scrolled away from it). */
  start: boolean
  /** There is more content past the end of the view. */
  end: boolean
}

/** Which sides of a horizontal scroller still hide content; a pixel of rounding is not content. */
export function scrollEdges({ scrollLeft, clientWidth, scrollWidth }: ScrollMetrics, tolerance = 1): ScrollEdges {
  // A right-to-left area scrolls into negative values: the distance travelled is what counts.
  const travelled = Math.abs(scrollLeft)
  return {
    start: travelled > tolerance,
    end: travelled + clientWidth < scrollWidth - tolerance,
  }
}
