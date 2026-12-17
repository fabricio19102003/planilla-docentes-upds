import { Info } from 'lucide-react'
import { isValidElement, useEffect, useId, useRef, useState, type PointerEvent, type ReactElement, type ReactNode } from 'react'

import { useStudentT } from '@/i18n/student/useStudentLanguage'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export interface InfoTipProps {
  /** The explanation shown in the glass tip. */
  content: ReactNode
  /** Accessible name of the default (i) trigger. */
  label?: string
  /** A focusable element (button, link) to describe instead of the default (i) button; it receives the trigger props. */
  children?: ReactElement<{ children?: ReactNode }>
  side?: 'top' | 'bottom' | 'left' | 'right'
  className?: string
  /** Opens as soon as it mounts: the deferred stand-in (DeferredInfoTip) was already hovered or tapped. */
  defaultOpen?: boolean
  /** Takes the focus as soon as it mounts: the deferred stand-in had it. */
  focusOnMount?: boolean
  /** The mouse was hovering the deferred stand-in: opens after this many ms unless it leaves or presses first. */
  openOnHoverAfter?: number
}

const focusNode = (node: HTMLElement | null) => node?.focus()

/**
 * Glass tooltip on the ui/tooltip primitive. Opens on hover and keyboard focus (base-ui), on tap on touch screens
 * and closes with Escape or a second tap. The trigger is a 44px button; the text is also its aria-describedby.
 */
export function InfoTip({ content, label, children, side = 'top', className, defaultOpen = false, focusOnMount = false, openOnHoverAfter }: InfoTipProps) {
  const t = useStudentT()
  const [open, setOpen] = useState(defaultOpen)
  const pointerType = useRef('')
  const descriptionId = useId()

  const hoverOpen = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancelHoverOpen = () => clearTimeout(hoverOpen.current)
  useEffect(() => {
    if (openOnHoverAfter === undefined) return
    hoverOpen.current = setTimeout(() => setOpen(true), openOnHoverAfter)
    return cancelHoverOpen
  }, [openOnHoverAfter])

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    cancelHoverOpen()
    pointerType.current = event.pointerType
  }
  // Touch has no hover or focus ring: a tap toggles the tip. Mouse and keyboard keep the base-ui behaviour.
  const onClick = () => {
    if (pointerType.current === 'touch') setOpen((current) => !current)
    pointerType.current = ''
  }

  const custom = isValidElement<{ children?: ReactNode }>(children)

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={custom ? children : <button type="button" aria-label={label ?? t('common.moreInfo')} className={cn('sp-infotip-trigger', className)} />}
        ref={focusOnMount ? focusNode : undefined}
        aria-describedby={descriptionId}
        onPointerDown={onPointerDown}
        onPointerLeave={cancelHoverOpen}
        onClick={onClick}
      >
        {custom ? children.props.children : <Info aria-hidden="true" />}
      </TooltipTrigger>
      <span id={descriptionId} className="sp-sr-only">
        {content}
      </span>
      <TooltipPopup side={side} sideOffset={8} role="tooltip" className="sp-tip">
        {content}
      </TooltipPopup>
    </Tooltip>
  )
}
