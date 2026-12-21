/** Where a scroll area has more content to reach: before its start (scrolled away from it) and/or past its end. */
export interface ScrollMetrics { scrollLeft: number; clientWidth: number; scrollWidth: number }

/** Sub-pixel scroll positions leave a gap this wide at the end that is not content. */
const EDGE_TOLERANCE = 1

export function scrollEdges({ scrollLeft, clientWidth, scrollWidth }: ScrollMetrics): { start: boolean; end: boolean } {
  // A right-to-left area scrolls into negative values: the distance travelled is what counts.
  const travelled = Math.abs(scrollLeft)
  return { start: travelled > EDGE_TOLERANCE, end: travelled + clientWidth < scrollWidth - EDGE_TOLERANCE }
}
