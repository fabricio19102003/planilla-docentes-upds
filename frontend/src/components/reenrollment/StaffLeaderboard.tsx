import { Crown, Medal, Trophy } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'

import { useReenrollmentLeaderboard } from '@/api/hooks/useReenrollmentLeaderboard'
import { PersonAvatar } from '@/components/shared/PersonAvatar'
import { TONE_CHIP, TONE_TEXT, type Tone } from '@/components/shared/tones'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/context/AuthContext'
import {
  EMPTY_LEADERBOARD_TEXT,
  LEADERBOARD_PERIODS,
  isCurrentUser,
  podiumSplit,
  rankLabel,
  rowKey,
  tallyLabel,
  type LeaderboardPeriod,
  type LeaderboardRow,
} from '@/lib/staffLeaderboard'
import { apiErrorMessage } from '@/lib/userCredentials'
import { cn } from '@/lib/utils'

// Gold, silver and bronze are conveyed by the icon and the label too, never by colour alone.
const MEDAL_TONE: Record<number, Tone> = { 1: 'warning', 2: 'neutral', 3: 'info' }

function YouBadge() {
  return <span className={cn('rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold leading-none', TONE_CHIP.primary)}>Tú</span>
}

function MedalIcon({ rank }: { rank: number }) {
  const Icon = rank === 1 ? Crown : Medal
  return <Icon aria-hidden="true" className={cn('size-5', TONE_TEXT[MEDAL_TONE[rank] ?? 'neutral'])} />
}

interface Slot {
  row: LeaderboardRow
  /** Visual order and pedestal height; the DOM keeps the reading order 1st, 2nd, 3rd. */
  className: string
  pedestal: string
}

function Podium({ podium, currentUserId, spring }: { podium: (LeaderboardRow | null)[]; currentUserId: number | undefined; spring: object }) {
  const [left, centre, right] = podium
  const slots = [
    centre && { row: centre, className: 'order-2', pedestal: 'h-16' },
    left && { row: left, className: 'order-1', pedestal: 'h-11' },
    right && { row: right, className: 'order-3', pedestal: 'h-8' },
  ].filter((slot): slot is Slot => Boolean(slot))
  return (
    <ol aria-label="Podio" className="flex items-end justify-center gap-2 sm:gap-3">
      {slots.map(({ row, className, pedestal }) => {
        const mine = isCurrentUser(row, currentUserId)
        return (
          <motion.li key={rowKey(row)} layout transition={spring} data-current={mine ? '' : undefined}
            className={cn('flex w-1/3 max-w-36 min-w-0 flex-col items-center gap-1 text-center', className)}>
            <MedalIcon rank={row.rank} />
            <PersonAvatar name={row.full_name} colorKey={row.user_id ?? row.full_name} size="lg" className={cn(mine && 'ring-2 ring-primary ring-offset-2 ring-offset-card')} />
            <span className="line-clamp-2 w-full text-sm font-medium leading-tight text-foreground" title={row.full_name}>{row.full_name}</span>
            {mine && <YouBadge />}
            <span className="text-xs text-muted-foreground">{tallyLabel(row)}</span>
            <div className={cn('mt-1 flex w-full items-start justify-center rounded-t-lg pt-1.5 text-base font-semibold tabular-nums', TONE_CHIP[MEDAL_TONE[row.rank] ?? 'neutral'], pedestal)}>
              <span className="sr-only">{rankLabel(row.rank)} lugar, </span>{row.total}
            </div>
          </motion.li>
        )
      })}
    </ol>
  )
}

function RankedList({ rows, currentUserId, spring, reduceMotion }: { rows: LeaderboardRow[]; currentUserId: number | undefined; spring: object; reduceMotion: boolean }) {
  return (
    <ol aria-label="Resto del ranking" className="space-y-1">
      {rows.map((row) => {
        const mine = isCurrentUser(row, currentUserId)
        return (
          <motion.li key={rowKey(row)} layout transition={spring} data-current={mine ? '' : undefined}
            initial={reduceMotion ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
            className={cn('flex items-center gap-3 rounded-lg px-2.5 py-2', mine ? 'bg-primary/8 ring-1 ring-primary/30' : 'hover:bg-muted/50')}>
            <span className="w-7 shrink-0 text-sm font-semibold tabular-nums text-muted-foreground">{rankLabel(row.rank)}</span>
            <PersonAvatar name={row.full_name} colorKey={row.user_id ?? row.full_name} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <span className="truncate" title={row.full_name}>{row.full_name}</span>
                {mine && <YouBadge />}
              </p>
              <p className="text-xs text-muted-foreground">{tallyLabel(row)}</p>
            </div>
            <span className="shrink-0 text-lg font-semibold tabular-nums text-foreground" aria-label={`${row.total} en total`}>{row.total}</span>
          </motion.li>
        )
      })}
    </ol>
  )
}

function LeaderboardSkeleton() {
  return (
    <div aria-label="Cargando ranking" role="status" className="space-y-3">
      <div className="flex items-end justify-center gap-3">
        <Skeleton className="h-24 w-1/4 rounded-lg" />
        <Skeleton className="h-32 w-1/4 rounded-lg" />
        <Skeleton className="h-20 w-1/4 rounded-lg" />
      </div>
      {[0, 1, 2].map((n) => <Skeleton key={n} className="h-10 w-full rounded-lg" />)}
    </div>
  )
}

/** Staff ranked by the re-enrollment requests they completed or observed: podium for the top three, list for the rest. */
export function StaffLeaderboard({ windowId }: { windowId: number }) {
  const [period, setPeriod] = useState<LeaderboardPeriod>('week')
  const query = useReenrollmentLeaderboard(period, windowId)
  const { user } = useAuth()
  const reduceMotion = useReducedMotion() ?? false
  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, stiffness: 380, damping: 34 }
  const hint = LEADERBOARD_PERIODS.find((tab) => tab.value === period)?.hint

  const rows = query.data?.rows ?? []
  const { podium, rest } = podiumSplit(rows)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Trophy aria-hidden="true" className="size-4 text-warning-foreground" />Personal con más solicitudes atendidas</CardTitle>
        <CardDescription>Cada solicitud realizada u observada cuenta una vez por persona. {hint}.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs value={period} onValueChange={(value) => setPeriod(value as LeaderboardPeriod)}>
          <TabsList aria-label="Período del ranking">
            {LEADERBOARD_PERIODS.map((tab) => <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>)}
          </TabsList>
          <TabsContent value={period} className="pt-3">
            {query.isError && !query.data
              ? <Alert variant="error" role="alert"><AlertTitle>{apiErrorMessage(query.error, 'No se pudo cargar el ranking.')}</AlertTitle></Alert>
              : query.isPending
                ? <LeaderboardSkeleton />
                : rows.length === 0
                  ? (
                    <div className="flex flex-col items-center gap-2 py-8 text-center">
                      <Trophy aria-hidden="true" className="size-8 text-muted-foreground/60" />
                      <p className="max-w-64 text-sm text-muted-foreground">{EMPTY_LEADERBOARD_TEXT}</p>
                    </div>
                  )
                  : (
                    <div aria-busy={query.isPlaceholderData} className={cn('space-y-4 transition-opacity', query.isPlaceholderData && 'opacity-60')}>
                      <Podium podium={podium} currentUserId={user?.id} spring={spring} />
                      {rest.length > 0 && <RankedList rows={rest} currentUserId={user?.id} spring={spring} reduceMotion={reduceMotion} />}
                    </div>
                  )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  )
}
