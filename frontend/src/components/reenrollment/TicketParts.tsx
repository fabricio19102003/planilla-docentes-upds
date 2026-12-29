/* eslint-disable react-refresh/only-export-components -- small presentational helpers shared by the board card and the request sheet. */
import { Ban, CalendarClock, CheckCircle2, Clock, Hourglass, ListChecks, MessageSquareText, MessageSquareWarning, RotateCcw, Send, TicketCheck, TicketPlus, UserCheck, UserMinus, XCircle, Eye } from 'lucide-react'
import { useState, type ComponentType, type ReactNode } from 'react'

import { useStaff } from '@/api/hooks/useReenrollment'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/context/AuthContext'
import { assigneeLabel, canTake } from '@/lib/reenrollmentBoard'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'
import {
  capacityView,
  type Assignee, type CapacityTone, type PaymentStatusValue, type RequestEventKind, type RequestGroup, type RequestStatusValue, type SheetTone,
} from '@/lib/reenrollmentState'

type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

/** Classes of each colour family of the staff sheet: SIPAD tokens only, with light and dark steps. */
export const TONES: Record<SheetTone, { tint: string; icon: string; chip: string; wash: string; text: string; fill: string }> = {
  info: { tint: 'border-info/25 bg-info/10 dark:bg-info/16', icon: 'bg-info/16 text-info-foreground dark:bg-info/24', chip: 'border-info/30', wash: 'bg-info/10 dark:bg-info/16', text: 'text-info-foreground', fill: 'bg-info' },
  success: { tint: 'border-success/25 bg-success/10 dark:bg-success/16', icon: 'bg-success/16 text-success-foreground dark:bg-success/24', chip: 'border-success/30', wash: 'bg-success/10 dark:bg-success/16', text: 'text-success-foreground', fill: 'bg-success' },
  warning: { tint: 'border-warning/30 bg-warning/12 dark:bg-warning/16', icon: 'bg-warning/20 text-warning-foreground dark:bg-warning/24', chip: 'border-warning/35', wash: 'bg-warning/12 dark:bg-warning/16', text: 'text-warning-foreground', fill: 'bg-warning' },
  destructive: { tint: 'border-destructive/25 bg-destructive/10 dark:bg-destructive/16', icon: 'bg-destructive/16 text-destructive-foreground dark:bg-destructive/24', chip: 'border-destructive/30', wash: 'bg-destructive/10 dark:bg-destructive/16', text: 'text-destructive-foreground', fill: 'bg-destructive' },
  violet: { tint: 'border-tone-violet/25 bg-tone-violet/10 dark:bg-tone-violet/16', icon: 'bg-tone-violet/16 text-tone-violet-foreground dark:bg-tone-violet/24', chip: 'border-tone-violet/30', wash: 'bg-tone-violet/10 dark:bg-tone-violet/16', text: 'text-tone-violet-foreground', fill: 'bg-tone-violet' },
  cyan: { tint: 'border-tone-cyan/25 bg-tone-cyan/10 dark:bg-tone-cyan/16', icon: 'bg-tone-cyan/16 text-tone-cyan-foreground dark:bg-tone-cyan/24', chip: 'border-tone-cyan/30', wash: 'bg-tone-cyan/10 dark:bg-tone-cyan/16', text: 'text-tone-cyan-foreground', fill: 'bg-tone-cyan' },
  primary: { tint: 'border-primary/25 bg-primary/8 dark:bg-primary/16', icon: 'bg-primary/14 text-tone-primary-foreground dark:bg-primary/24', chip: 'border-primary/30', wash: 'bg-primary/8 dark:bg-primary/16', text: 'text-tone-primary-foreground', fill: 'bg-primary' },
  neutral: { tint: 'border-border bg-muted/60', icon: 'bg-muted text-muted-foreground', chip: 'border-border', wash: 'bg-muted/50', text: 'text-muted-foreground', fill: 'bg-muted-foreground/50' },
}

/** Header band of the request sheet by status: gradient wash, top strip, solid status pill and icon. */
export const STATUS_BAND: Record<RequestStatusValue, { header: string; strip: string; pill: string; icon: IconComponent }> = {
  pendiente: { header: 'from-warning/30 via-warning/12 to-card', strip: 'bg-warning', pill: 'bg-solid-warning text-white', icon: Clock },
  observada: { header: 'from-destructive/26 via-destructive/10 to-card', strip: 'bg-destructive', pill: 'bg-solid-destructive text-white', icon: MessageSquareWarning },
  realizada: { header: 'from-success/28 via-success/10 to-card', strip: 'bg-success', pill: 'bg-solid-success text-white', icon: CheckCircle2 },
  anulada: { header: 'from-muted-foreground/20 via-muted to-card', strip: 'bg-muted-foreground/60', pill: 'bg-foreground/80 text-background', icon: Ban },
}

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

/** Tinted title bar of a sheet section: a bold title with a coloured icon chip. */
export function SectionHeader({ icon: Icon, title, id, tone = 'neutral' }: { icon: IconComponent; title: string; id?: string; tone?: SheetTone }) {
  return (
    <h3 id={id} className={cn('flex items-center gap-2.5 border-b px-4 py-2.5 text-sm font-bold text-foreground', TONES[tone].tint)}>
      <span className={cn('inline-flex size-7 items-center justify-center rounded-lg', TONES[tone].icon)}>
        <Icon aria-hidden className="size-4" />
      </span>
      {title}
    </h3>
  )
}

export function SectionCard({ children }: { children: ReactNode }) {
  return <div className="space-y-3 p-4">{children}</div>
}

/** A key fact of the request (semester, main group, plan, payment, migration) as a tinted chip. */
export function StatChip({ icon: Icon, label, value, tone }: { icon: IconComponent; label: string; value: ReactNode; tone: SheetTone }) {
  return (
    <li className={cn('relative isolate flex min-w-0 items-center gap-2.5 overflow-hidden rounded-xl border bg-card px-2.5 py-1.5 shadow-xs/5 sm:px-3 sm:py-2', TONES[tone].chip)}>
      <span aria-hidden="true" className={cn('absolute inset-0 -z-10', TONES[tone].wash)} />
      <span className={cn('inline-flex size-8 shrink-0 items-center justify-center rounded-lg', TONES[tone].icon)}>
        <Icon aria-hidden className="size-4" />
      </span>
      <span className="min-w-0">
        <span className={cn('block text-[0.6875rem] font-bold uppercase tracking-wide', TONES[tone].text)}>{label}</span>
        <span className="block text-sm font-bold leading-tight text-foreground">{value}</span>
      </span>
    </li>
  )
}

const CAPACITY_BADGE: Record<CapacityTone, 'success' | 'warning' | 'error' | 'outline'> = {
  success: 'success', warning: 'warning', destructive: 'error', neutral: 'outline',
}

type CapacityGroup = Pick<RequestGroup, 'capacity' | 'taken' | 'free' | 'is_full'>

/** «30 cupos libres» or «Lleno», coloured by how much room is left. */
export function CapacityBadge({ group }: { group: CapacityGroup }) {
  const view = capacityView(group)
  return <Badge variant={CAPACITY_BADGE[view.tone]} size="sm" className="font-semibold">{view.status}</Badge>
}

/** The bar alone, filled by what is taken. Decorative inside lists whose text already says the places (select options). */
export function CapacityMeter({ group, label, decorative = false }: { group: CapacityGroup & Pick<RequestGroup, 'code'>; label?: string; decorative?: boolean }) {
  const view = capacityView(group)
  return (
    <div
      role={decorative ? undefined : 'meter'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : label ?? `Capacidad del grupo ${group.code}`}
      aria-valuemin={decorative ? undefined : 0}
      aria-valuemax={decorative ? undefined : Math.max(group.capacity ?? 0, group.taken, 1)}
      aria-valuenow={decorative ? undefined : group.taken}
      aria-valuetext={decorative ? undefined : `${view.numbers}, ${view.status}`}
      className="h-2 overflow-hidden rounded-full bg-muted"
    >
      <div className={cn('h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none', TONES[view.tone].fill)} style={{ width: `${view.percent}%` }} />
    </div>
  )
}

/** Places of a group: the bar, «taken / capacity» and the free-places badge. */
export function CapacityBar({ group, label }: { group: CapacityGroup & Pick<RequestGroup, 'code'>; label?: string }) {
  return (
    <div className="space-y-1.5">
      <CapacityMeter group={group} label={label} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold tabular-nums text-foreground">{capacityView(group).numbers}</span>
        <CapacityBadge group={group} />
      </div>
    </div>
  )
}

/** Icon and tone of each history event kind. */
export const EVENT_ICONS: Record<RequestEventKind, { icon: IconComponent; tone: string }> = {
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
  chosen: { icon: ListChecks, tone: 'bg-info/16 text-info-foreground' },
  payment_validated: { icon: CheckCircle2, tone: 'bg-success/16 text-success-foreground' },
  expired: { icon: Hourglass, tone: 'bg-destructive/16 text-destructive-foreground' },
  plan_ticket_opened: { icon: TicketPlus, tone: 'bg-warning/16 text-warning-foreground' },
  plan_ticket_resolved: { icon: TicketCheck, tone: 'bg-success/16 text-success-foreground' },
  annulled: { icon: Ban, tone: 'bg-destructive/16 text-destructive-foreground' },
  term_extended: { icon: CalendarClock, tone: 'bg-info/16 text-info-foreground' },
}

/** Who is responsible for the ticket: take it, hand it to a colleague or free it. Sits inline in a sheet header. */
export function AssigneeControl({ selectId, assignee, pending, error, onAssign }: {
  selectId: string
  assignee: Assignee | null
  pending: boolean
  error: unknown
  onAssign: (userId: number | null) => void
}) {
  const { user } = useAuth()
  const staff = useStaff()
  const assigneeItems = [{ value: null, label: 'Sin asignar' }, ...(staff.data?.map((member) => ({ value: String(member.id), label: member.full_name })) ?? [])]
  return (
    <div className="space-y-2 rounded-xl border bg-card/80 px-3 py-2 shadow-xs/5" role="group" aria-label="Responsable">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <AssigneeAvatar assignee={assignee} size="md" />
        <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Responsable</span>
        <span className={assignee ? 'text-sm font-semibold text-foreground' : 'text-sm text-muted-foreground'}>{assigneeLabel(assignee)}</span>
        <span className="flex items-center gap-1">
          {canTake(assignee, user?.id) && user && <Button size="sm" variant="outline" disabled={pending} onClick={() => onAssign(user.id)}>Tomar</Button>}
          {assignee && <Button size="sm" variant="ghost" disabled={pending} onClick={() => onAssign(null)}>Quitar</Button>}
        </span>
        <span className="ml-auto flex min-w-48 items-center gap-2 max-sm:min-w-0 max-sm:flex-1">
          <Label htmlFor={selectId} className="shrink-0 text-xs text-muted-foreground">Asignar a</Label>
          <Select value={assignee ? String(assignee.id) : null} items={assigneeItems} disabled={pending || !staff.data}
            onValueChange={(value) => onAssign(value ? Number(value) : null)}>
            <SelectTrigger id={selectId} size="sm" className="min-w-0 flex-1 sm:w-48 sm:flex-none"><SelectValue /></SelectTrigger>
            <SelectPopup>
              {assigneeItems.map((item) => <SelectItem key={item.value ?? 'none'} value={item.value}>{item.label}</SelectItem>)}
            </SelectPopup>
          </Select>
        </span>
      </div>
      {error ? <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(error, 'No se pudo cambiar el responsable.')}</AlertTitle></Alert> : null}
    </div>
  )
}

/** The internal note composer of a history; notes never reach the student. */
export function NoteForm({ id, pending, error, onAdd }: {
  id: string
  pending: boolean
  error: unknown
  /** `done` empties the field once the note is saved. */
  onAdd: (message: string, done: () => void) => void
}) {
  const [note, setNote] = useState('')
  const text = note.trim()
  return (
    <form
      className="space-y-2 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (text) onAdd(text, () => setNote(''))
      }}
    >
      <Label htmlFor={id}>Nota interna</Label>
      <Textarea id={id} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)}
        placeholder="Solo la ve el personal de Registro; el estudiante no la recibe." />
      <Button type="submit" size="sm" disabled={pending || text.length === 0}>Agregar nota</Button>
      {error ? <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(error, 'No se pudo guardar la nota.')}</AlertTitle></Alert> : null}
    </form>
  )
}
