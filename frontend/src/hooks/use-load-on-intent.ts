import { useState, type PointerEvent } from 'react'

/** The first sign that someone is about to use a control whose heavy half is still a lazy chunk. */
export type LoadIntent = 'hover' | 'focus' | 'press' | 'touch'

/**
 * Handlers for the static stand-in of a control: the first hover, focus or press starts loading the real one.
 * `pointerInside` says whether the mouse is still over the stand-in.
 */
export function useLoadOnIntent() {
  const [intent, setIntent] = useState<LoadIntent | null>(null)
  const [pointerInside, setPointerInside] = useState(false)

  const handlers = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      setPointerInside(true)
      setIntent((current) => current ?? 'hover')
    },
    onPointerLeave: () => setPointerInside(false),
    onFocus: () => setIntent((current) => current ?? 'focus'),
    // A press outranks the hover and the focus that come with it.
    onPointerDown: (event: PointerEvent) => setIntent(event.pointerType === 'touch' ? 'touch' : 'press'),
  }

  return { intent, pointerInside, handlers }
}
