import { Info } from 'lucide-react'
import { Suspense, cloneElement, isValidElement, useEffect, useId, useState, type ReactNode } from 'react'

import { useLoadOnIntent } from '@/hooks/use-load-on-intent'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { lazyNamed } from '@/lib/lazyNamed'
import { cn } from '@/lib/utils'
import type { InfoTipProps } from './InfoTip'

// The tooltip machinery (floating-ui, base-ui popups) is a separate chunk: the portal paints with this stand-in, which
// has the markup of the trigger, and swaps in the real InfoTip on the first hover, focus or press.
const loadInfoTip = () => import('./InfoTip')
const LoadedInfoTip = lazyNamed(loadInfoTip, 'InfoTip')

/** The hover delay the real tooltip would have counted by the time its chunk arrives. */
const HOVER_OPEN_MS = 350
/** How often a swap that is waiting for the child to be left alone looks again. */
const SWAP_RETRY_MS = 250
/** A press inside a child with controls needs a moment to take the focus or open its popup before it counts as in use. */
const SWAP_SETTLE_MS = 400
/** A custom child holding controls of its own (the theme toggle) keeps state that the swap would reset. */
const CONTROLS = 'button, a[href], input, select, textarea, [aria-expanded]'

/** The child is being used: focus inside it, a popup of its own open, or a press waiting for its popup to load. */
const inUse = (node: HTMLElement) =>
  node.contains(document.activeElement) || node.querySelector('[aria-expanded="true"], [data-open-pending]') !== null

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
  const [swap, setSwap] = useState<Swap | null>(null)
  const { content, label, children, className } = props

  useEffect(() => {
    if (!intent || swap) return
    void loadInfoTip()
    const holdsControls = triggerNode?.querySelector(CONTROLS) != null
    let timer: ReturnType<typeof setTimeout>
    const trySwap = () => {
      // Swapping remounts the child: while someone is using a control inside it, wait.
      if (triggerNode && holdsControls && inUse(triggerNode)) {
        timer = setTimeout(trySwap, SWAP_RETRY_MS)
        return
      }
      setSwap({ hadFocus: Boolean(triggerNode?.contains(document.activeElement)) })
    }
    timer = setTimeout(trySwap, holdsControls ? SWAP_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [intent, swap, triggerNode])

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
  if (!swap) return standIn

  return (
    <Suspense fallback={standIn}>
      <LoadedInfoTip
        {...props}
        defaultOpen={intent === 'touch'}
        focusOnMount={swap.hadFocus}
        openOnHoverAfter={intent === 'hover' && pointerInside ? HOVER_OPEN_MS : undefined}
      />
    </Suspense>
  )
}
