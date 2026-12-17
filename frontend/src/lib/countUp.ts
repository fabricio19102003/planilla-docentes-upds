/** Duration of the dashboard count-up, between the 600 and 800 ms the spec asks for. */
export const COUNT_UP_DURATION_MS = 700

/** Decelerating curve: fast at the start, settling on the target. Clamped to 0..1. */
export function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t))
  return 1 - (1 - clamped) ** 3
}

/** Linear interpolation; `progress` 1 returns `to` exactly (no float drift). */
export function interpolate(from: number, to: number, progress: number): number {
  if (progress >= 1) return to
  return from + (to - from) * progress
}

/** Value shown `elapsedMs` after the animation started, counting from 0 up to `target`. */
export function countUpFrame(target: number, elapsedMs: number, durationMs: number = COUNT_UP_DURATION_MS): number {
  return interpolate(0, target, easeOutCubic(elapsedMs / durationMs))
}

/** The number to animate to, or null when the value is not a finite number and must render unchanged. */
export function countUpTarget(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** CSS `cubic-bezier(x1, y1, x2, y2)` as a function of time (0..1) to progress (0..1). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const axis = (a: number, b: number, s: number) => 3 * a * (1 - s) ** 2 * s + 3 * b * (1 - s) * s ** 2 + s ** 3
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    // Bisection on the x axis: 40 steps are far below a pixel for a count-up.
    let low = 0
    let high = 1
    let s = t
    for (let step = 0; step < 40; step++) {
      s = (low + high) / 2
      if (axis(x1, x2, s) < t) low = s
      else high = s
    }
    return axis(y1, y2, s)
  }
}

/** Runs `onFrame` with the eased value from `from` to `to` over `durationMs` on animation frames; returns a stop function. */
export function runCountUp(
  { from, to, durationMs, ease }: { from: number; to: number; durationMs: number; ease: (t: number) => number },
  onFrame: (value: number) => void,
  onDone: () => void,
): () => void {
  let frame = 0
  let start: number | null = null
  const tick = (now: number) => {
    start ??= now
    const progress = Math.min(1, (now - start) / durationMs)
    if (progress >= 1) {
      onDone()
      return
    }
    onFrame(interpolate(from, to, ease(progress)))
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}
