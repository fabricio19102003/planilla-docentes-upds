import { useId } from 'react'
import { BellOff, BellRing, CircleCheck, Info, Smartphone } from 'lucide-react'

import type { PushOptInFailure, PushOptInView } from '@/api/hooks/usePushOptIn'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

export interface PushOptInCopy {
  title: string
  lead: string
  enable: string
  enabling: string
  active: string
  blocked: string
  unsupported: string
  ios: string
  unavailable: string
  error: string
  notConfigured: string
}

interface PushOptInPanelProps {
  state: PushOptInView
  busy: boolean
  failure: PushOptInFailure | null
  onEnable: () => void
  copy: PushOptInCopy
  className?: string
}

const NOTICES = {
  active: { variant: 'success', Icon: CircleCheck },
  blocked: { variant: 'warning', Icon: BellOff },
  'ios-install': { variant: 'info', Icon: Smartphone },
  unsupported: { variant: 'default', Icon: Info },
  unavailable: { variant: 'default', Icon: Info },
} as const

/**
 * The «Activar notificaciones» control of a portal. The permission is only asked when the person taps the button
 * (iOS requires it); every other state explains itself instead of offering a dead button.
 */
export function PushOptInPanel({ state, busy, failure, onEnable, copy, className }: PushOptInPanelProps) {
  const titleId = useId()

  if (state === 'checking') return <Skeleton aria-hidden="true" className={cn('h-24 w-full rounded-2xl', className)} />

  if (state === 'idle') {
    return (
      <section aria-labelledby={titleId} data-state={state} className={cn('grid gap-3 rounded-2xl border bg-card p-4 text-card-foreground', className)}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <BellRing className="size-4.5" />
            </span>
            <div className="min-w-0 space-y-0.5">
              <h3 id={titleId} className="text-sm font-semibold">{copy.title}</h3>
              <p className="text-sm text-muted-foreground">{copy.lead}</p>
            </div>
          </div>
          <Button type="button" size="lg" className="w-full sm:w-auto" onClick={onEnable} disabled={busy}>
            {busy ? copy.enabling : copy.enable}
          </Button>
        </div>
        {failure && (
          <Alert variant="error">
            <AlertDescription className="text-destructive-foreground">
              {failure === 'server-not-configured' ? copy.notConfigured : copy.error}
            </AlertDescription>
          </Alert>
        )}
      </section>
    )
  }

  const { variant, Icon } = NOTICES[state]
  const text = { active: copy.active, blocked: copy.blocked, 'ios-install': copy.ios, unsupported: copy.unsupported, unavailable: copy.unavailable }[state]
  return (
    <Alert role="status" variant={variant} data-state={state} className={className}>
      <Icon aria-hidden="true" />
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  )
}
