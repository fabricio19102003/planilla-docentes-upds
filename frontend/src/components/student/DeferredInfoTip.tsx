import { Info } from 'lucide-react'
import { cloneElement, isValidElement, useEffect, useId, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { cn } from '@/lib/utils'
import type { InfoTip as InfoTipComponent, InfoTipProps } from './InfoTip'

// The tooltip machinery (floating-ui, base-ui popups) is a separate chunk: the portal paints with this stand-in, which
// has the markup of the trigger, and swaps in the real InfoTip on the first hover, focus or press. The swap replaces the
// wrapped child with a new one, so it runs only once the chunk is in hand (no Suspense fallback, which would replace the
// child a second time) and only while nobody is pressing or using the child: a press that a swap cut in two is a click
// that never happens.
const loadInfoTip = () => import('./InfoTip')

/** The hover delay the real tooltip would have counted by the time its chunk arrives. */
const HOVER_OPEN_MS = 350
/** How often a swap that is waiting for the child to be left alone looks again. */
const SWAP_RETRY_MS = 250
/** How often a swap that is waiting for a press to come up looks again. */
const PRESS_RETRY_MS = 50
/** A press inside a child with controls needs a moment to take the focus or open its popup before it counts as in use. */
const SWAP_SETTLE_MS = 400
/** A custom child holding controls of its own (the theme toggle) keeps state that the swap would reset. */
const CONTROLS = 'button, a[href], input, select, textarea, [aria-expanded]'

/** The child is being used: focus inside it, a popup of its own open, or a press waiting for its popup to load. */
const inUse = (node: HTMLElement) =>
  node.contains(document.activeElement) || node.querySelector('[aria-expanded="true"], [data-open-pending]') !== null

/** A pointer or a key is down somewhere: a swap now would cut the press in two and the click would never happen. */
let pressing = false
let trackingPress = false
function trackPress() {
  if (trackingPress) return
  trackingPress = true
  const down = () => { pressing = true }
  const up = () => { pressing = false }
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, down, true)
  for (const type of ['pointerup', 'pointercancel', 'keyup', 'blur']) window.addEventListener(type, up, true)
}

interface Swap {
  /** The focus was inside the stand-in when it was swapped, so the real trigger takes it. */
  hadFocus: boolean
}

/** InfoTip whose popup code loads on first use; same props, same trigger markup. */
export function DeferredInfoTip(props: InfoTipProps) {
  const t = useStudentT()
  const descriptionId = useId()
  const [triggerNode, setTriggerNode] = useState<HTMLElement | null>(null)
  const { intent, pointerInside, handlers } = useLoadOnIntent()
  const [loaded, setLoaded] = useState<{ Component: typeof InfoTipComponent } | null>(null)
  const [settled, setSettled] = useState(false)
  const [swap, setSwap] = useState<Swap | null>(null)
  const { content, label, children, className } = props

  useEffect(trackPress, [])

  useEffect(() => {
    if (!intent || loaded) return
    let current = true
    loadInfoTip().then(
      ({ InfoTip }) => { if (current) setLoaded({ Component: InfoTip }) },
      // The chunk did not arrive: the stand-in stays and the next intent asks again.
      () => undefined,
    )
    return () => { current = false }
  }, [intent, loaded])

  const holdsControls = triggerNode?.querySelector(CONTROLS) != null
  useEffect(() => {
    if (!intent || swap) return
    const timer = setTimeout(() => setSettled(true), holdsControls ? SWAP_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [intent, swap, holdsControls])

  useEffect(() => {
    if (!loaded || !settled || swap) return
    let timer: ReturnType<typeof setTimeout>
    const trySwap = () => {
      if (pressing || (triggerNode && holdsControls && inUse(triggerNode))) {
        timer = setTimeout(trySwap, pressing ? PRESS_RETRY_MS : SWAP_RETRY_MS)
        return
      }
      // Committed in this same task: nothing can be pressed between the check above and the new child.
      flushSync(() => setSwap({ hadFocus: Boolean(triggerNode?.contains(document.activeElement)) }))
    }
    timer = setTimeout(trySwap, 0)
    return () => clearTimeout(timer)
  }, [loaded, settled, swap, triggerNode, holdsControls])

  const custom = isValidElement<{ children?: ReactNode }>(children)
  const trigger = custom ? (
    cloneElement(children, { ...handlers, ref: setTriggerNode, 'aria-describedby': descriptionId } as object)
  ) : (
    <button
      ref={setTriggerNode}
      type="button"
      aria-label={label ?? t('common.moreInfo')}
      aria-describedby={descriptionId}
      className={cn('sp-infotip-trigger', className)}
      {...handlers}
    >
      <Info aria-hidden="true" />
    </button>
  )
  const standIn = (
    <>
      {trigger}
      <span id={descriptionId} className="sp-sr-only">
        {content}
      </span>
    </>
  )
  if (!swap || !loaded) return standIn

  return (
    <loaded.Component
      {...props}
      defaultOpen={intent === 'touch'}
      focusOnMount={swap.hadFocus}
      openOnHoverAfter={intent === 'hover' && pointerInside ? HOVER_OPEN_MS : undefined}
    />
  )
}
