/* eslint-disable react-refresh/only-export-components -- small presentational helpers shared by the board card and the request sheet. */
import {
  CalendarClock, CheckCircle2, MessageSquareText, RotateCcw, Send, UserCheck, UserMinus, XCircle, Eye,
} from 'lucide-react'
import type { ComponentType, ReactNode } from 'react'

import { cn } from '@/lib/utils'
import type { Assignee, PaymentStatusValue, RequestEventKind } from '@/lib/reenrollmentState'

/** «Ana María Pérez» -> «AP»: first letter of the first and last words. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const first = words[0][0]
  const last = words.length > 1 ? words[words.length - 1][0] : ''
  return `${first}${last}`.toUpperCase()
}

/** Accent of the card by payment state: tokens only. */
export const PAYMENT_ACCENT: Record<PaymentStatusValue, string> = {
  al_dia: 'bg-success',
  no_al_dia: 'bg-destructive',
  sin_configurar: 'bg-muted-foreground/40',
}

/** Round avatar with the assignee initials, or a dashed empty one. */
export function AssigneeAvatar({ assignee, size = 'sm' }: { assignee: Assignee | null; size?: 'sm' | 'md' }) {
  const box = size === 'md' ? 'size-8 text-xs' : 'size-6 text-[0.625rem]'
  if (!assignee) {
    return (
      <span
        className={cn('inline-flex shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground', box)}
        title="Sin asignar" aria-hidden="true"
      >
        ?
      </span>
    )
  }
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full bg-info/16 font-semibold text-info-foreground', box)}
      title={assignee.full_name} aria-hidden="true"
    >
      {initialsOf(assignee.full_name)}
    </span>
  )
}

/** Titled block of the request sheet with an icon. */
export function SectionHeader({ icon: Icon, title, id }: { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; title: string; id?: string }) {
  return (
    <h3 id={id} className="flex items-center gap-2 text-sm font-semibold text-foreground">
      <span className="inline-flex size-6 items-center justify-center rounded-md bg-muted text-muted-foreground">
        <Icon aria-hidden className="size-3.5" />
      </span>
      {title}
    </h3>
  )
}

export function SectionCard({ children }: { children: ReactNode }) {
  return <div className="space-y-3 rounded-xl border bg-card p-4">{children}</div>
}

/** Icon and tone of each history event kind. */
export const EVENT_ICONS: Record<RequestEventKind, { icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>; tone: string }> = {
  submitted: { icon: Send, tone: 'bg-info/16 text-info-foreground' },
  resubmitted: { icon: Send, tone: 'bg-info/16 text-info-foreground' },
  cancelled: { icon: XCircle, tone: 'bg-destructive/16 text-destructive-foreground' },
  completed: { icon: CheckCircle2, tone: 'bg-success/16 text-success-foreground' },
  observed: { icon: Eye, tone: 'bg-warning/16 text-warning-foreground' },
  reopened: { icon: RotateCcw, tone: 'bg-muted text-muted-foreground' },
  assigned: { icon: UserCheck, tone: 'bg-muted text-muted-foreground' },
  unassigned: { icon: UserMinus, tone: 'bg-muted text-muted-foreground' },
  note: { icon: MessageSquareText, tone: 'bg-info/16 text-info-foreground' },
  scheduled: { icon: CalendarClock, tone: 'bg-success/16 text-success-foreground' },
}
