import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CircleCheck,
  FileText,
  Equal,
  MessagesSquare,
  NotebookPen,
  Receipt,
  RotateCw,
  type LucideIcon,
} from 'lucide-react'

import { useBillingHistory, useCurrentBilling, useMyRequests, useMySchedule } from '@/api/hooks/useAuth'
import { useChatUnreadCount } from '@/api/hooks/useChat'
import { useUnreadCount } from '@/api/hooks/useNotifications'
import { PaymentFormula } from '@/components/portal/PaymentFormula'
import { PageHeader } from '@/components/shared/PageHeader'
import { StatusBadge } from '@/components/shared/StatusBadge'
import { TONE_DOT } from '@/components/shared/tones'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/context/AuthContext'
import { getTodayInBolivia } from '@/lib/boliviaDates'
import {
  buildPendingItems,
  countRecentlyAnswered,
  deltaSentence,
  formatBs,
  formatPublishedDate,
  groupPublishedMonths,
  latestPublishedMonth,
  monthInProgress,
  monthWord,
  nextAction,
  nextClass,
  paymentFormula,
  previousMonthDelta,
  type MonthDelta,
  type NextClass,
  type PaymentFormula as PaymentFormulaValues,
  type PublishedMonth,
} from '@/lib/docentePortal'

const MONTH_NAMES_LONG = new Intl.DateTimeFormat('es-BO', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'America/La_Paz',
})

function capitalize(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`
}

function firstName(fullName: string | undefined) {
  return fullName?.trim().split(/\s+/)[0] ?? ''
}

function FormulaSentence({ formula }: { formula: PaymentFormulaValues }) {
  const [only] = formula.lines
  return (
    <p className="text-sm text-muted-foreground">
      {formula.lines.length === 1 && only ? (
        <>
          Cobras por <b className="text-foreground">{only.hours} horas académicas</b> a{' '}
          <b className="tabular-nums text-foreground">{formatBs(only.rate)}</b> cada una.
        </>
      ) : (
        <>
          Cobras por{' '}
          {formula.lines.map((line, index) => (
            <span key={line.kind}>
              {index > 0 && ' y por '}
              <b className="text-foreground">
                {line.hours} horas de {line.kind === 'practice' ? 'prácticas' : 'teóricas'}
              </b>{' '}
              a <b className="tabular-nums text-foreground">{formatBs(line.rate)}</b>
            </span>
          ))}
          .
        </>
      )}{' '}
      {formula.showRetention && (
        <>
          De ese bruto se descuenta el <b className="text-foreground">RC-IVA</b>
          {formula.retentionPercent > 0 && <>, la retención del {formula.retentionPercent}%</>}
          {formula.showAdjustment ? ', y ' : '. '}
        </>
      )}
      {formula.showAdjustment && (
        <>
          {formula.showRetention ? 'se ' : 'Se '}
          {formula.adjustment >= 0 ? 'suma' : 'resta'} un <b className="text-foreground">ajuste administrativo</b>.{' '}
        </>
      )}
      Lo que queda es lo que recibes.
    </p>
  )
}

function DeltaLine({ delta }: { delta: MonthDelta }) {
  const Icon = delta.diff > 0 ? ArrowUp : delta.diff < 0 ? ArrowDown : Equal
  const previous = delta.previous.net
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-sm font-medium text-foreground">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      {deltaSentence(delta)}
      {previous !== null && <span className="font-normal tabular-nums text-muted-foreground">({formatBs(previous)})</span>}
    </p>
  )
}

function WhatToDo({ month }: { month: PublishedMonth }) {
  const action = nextAction(month)
  if (!action) return null
  const retention = action.kind === 'retention_letter'
  return (
    <div className="rounded-xl bg-muted/50 p-4">
      <h3 className="text-sm font-semibold text-foreground">Qué debes hacer</h3>
      <ul className="mt-3 divide-y text-sm">
        <li className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="text-muted-foreground">Factura</span>
          <b className="font-medium text-foreground">{retention ? 'No emites factura' : 'Emites factura'}</b>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="text-muted-foreground">Carta de retención</span>
          {retention ? <StatusBadge tone="warning">Se firma en rectorado</StatusBadge> : <b className="font-medium text-foreground">No la necesitas</b>}
        </li>
      </ul>
      <p className="mt-2 text-sm text-muted-foreground">Siguiente paso: {action.step.charAt(0).toLowerCase()}{action.step.slice(1)}</p>
      {action.to && action.cta && (
        <Button className="mt-3 w-full sm:w-auto" render={<Link to={action.to} />}>
          <FileText aria-hidden="true" />
          {action.cta}
        </Button>
      )}
    </div>
  )
}

function PaymentHero({ month, months }: { month: PublishedMonth; months: PublishedMonth[] }) {
  const formula = paymentFormula(month)
  const action = nextAction(month)
  const delta = previousMonthDelta(months, month)
  const published = formatPublishedDate(month.publishedAt)
  const name = `${monthWord(month.month)} ${month.year}`

  return (
    <Card className="gap-0 overflow-hidden" render={<section aria-label="Tu pago del mes" />}>
      <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-muted-foreground">
            <span>Tu pago de {name}</span>
            <StatusBadge tone="success">{published ? `Publicada el ${published}` : 'Publicada'}</StatusBadge>
          </h3>
          {formula && action ? (
            <>
              <p className="mt-2 break-words text-4xl font-semibold tracking-tight tabular-nums text-foreground sm:text-5xl" data-testid="payment-amount">
                {formatBs(formula.net)}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {action.kind === 'retention_letter'
                  ? 'Es tu líquido pagable: lo que recibes después de los descuentos y ajustes.'
                  : `${action.headline}: es el monto de tu planilla, emite tu factura por este valor.`}
              </p>
              {delta && <DeltaLine delta={delta} />}
            </>
          ) : (
            <p className="mt-2 text-2xl font-semibold text-muted-foreground">Monto no disponible por ahora</p>
          )}
        </div>
        {formula && <WhatToDo month={month} />}
      </div>

      {formula ? (
        <div className="space-y-3 border-t bg-muted/20 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-foreground">Cómo se calcula</h3>
            <Button variant="outline" size="sm" render={<Link to="/portal/planilla" />}>
              Ver detalle de la planilla
            </Button>
          </div>
          <FormulaSentence formula={formula} />
          <PaymentFormula formula={formula} monthLabel={name} />
        </div>
      ) : (
        <div className="border-t p-4 sm:p-6">
          <Alert variant="info">
            <Receipt aria-hidden="true" />
            <AlertTitle>Facturación publicada sin detalle disponible</AlertTitle>
            <AlertDescription>
              <p>El detalle de esta planilla no se pudo generar. Tus datos no se modificaron. Si necesitas el monto, pide el resumen de horas o escribe a Planillas.</p>
            </AlertDescription>
            <AlertAction>
              <Button variant="outline" size="sm" render={<Link to="/portal/requests" />}>
                Pedir resumen de horas
              </Button>
            </AlertAction>
          </Alert>
        </div>
      )}
    </Card>
  )
}

function HeroSkeleton() {
  return (
    <Card role="status" aria-busy="true" className="space-y-4 p-4 sm:p-6">
      <span className="sr-only">Cargando tu pago</span>
      <Skeleton className="h-4 w-56" />
      <Skeleton className="h-12 w-64" />
      <Skeleton className="h-4 w-full max-w-sm" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </Card>
  )
}

function EmptyHero({ label }: { label: string }) {
  const today = getTodayInBolivia()
  const month = Number(today.slice(5, 7))
  return (
    <Card className="gap-0" render={<section aria-label="Tu pago del mes" />}>
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-muted-foreground">
            <span>Tu pago de {monthWord(month)} {today.slice(0, 4)}</span>
            <StatusBadge tone="warning">Sin publicar</StatusBadge>
          </h3>
          <p className="mt-2 text-3xl font-semibold tracking-tight text-muted-foreground sm:text-4xl">Monto por publicar</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Administración todavía no publicó tus montos. Te avisamos por notificación cuando estén disponibles.
          </p>
        </div>
        <div className="rounded-xl bg-muted/50 p-4">
          <h3 className="text-sm font-semibold text-foreground">Mes en curso</h3>
          <p className="mt-2 text-sm text-muted-foreground">{label}. Es una referencia, no es el pago final.</p>
        </div>
      </div>
    </Card>
  )
}

interface SpaceLink {
  to: string
  icon: LucideIcon
  title: string
  detail: string
}

function Spaces({ links }: { links: SpaceLink[] }) {
  return (
    <Card className="gap-3 p-4 sm:p-6" render={<section aria-labelledby="home-spaces-heading" />}>
      <h3 id="home-spaces-heading" className="text-base font-semibold text-foreground">
        Tus espacios
      </h3>
      <ul className="space-y-1">
        {links.map(({ to, icon: Icon, title, detail }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex items-center gap-3 rounded-xl p-2 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 text-sm">
                <b className="block font-medium text-foreground">{title}</b>
                <span className="block break-words text-muted-foreground">{detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function classDetail(next: NextClass | null, loading: boolean) {
  if (loading) return 'Cargando tu horario…'
  if (!next) return 'Sin clases programadas'
  return `${next.isToday ? 'Hoy' : next.day} ${next.start} · ${next.subject}, ${next.group}`
}

export function DocenteHomePage() {
  const { user } = useAuth()
  const history = useBillingHistory()
  const current = useCurrentBilling()
  const schedule = useMySchedule()
  const requests = useMyRequests()
  const unreadMessages = useChatUnreadCount('docente').data ?? 0
  const unreadNotifications = useUnreadCount().data ?? 0

  const months = useMemo(() => groupPublishedMonths(history.data ?? []), [history.data])
  const latest = latestPublishedMonth(months)
  const now = new Date()
  const today = getTodayInBolivia(now)
  const progress = monthInProgress(today, months, Boolean(current.data))

  const pending = buildPendingItems({
    latest,
    answeredRequests: countRecentlyAnswered(requests.data ?? [], now),
    unreadMessages,
    unreadNotifications,
  })
  const next = schedule.data ? nextClass(schedule.data, now) : null

  const spaces: SpaceLink[] = [
    { to: '/portal/schedule', icon: CalendarDays, title: 'Mi dictado', detail: classDetail(next, schedule.isLoading) },
    { to: '/portal/examenes', icon: NotebookPen, title: 'Exámenes', detail: 'Crear, monitorear y calificar con tu sesión de UPDS Cobija' },
    {
      to: '/portal/chat',
      icon: MessagesSquare,
      title: 'Comunicación',
      detail:
        unreadMessages + unreadNotifications === 0
          ? 'Sin novedades'
          : [
              unreadMessages > 0 ? `${unreadMessages} ${unreadMessages === 1 ? 'mensaje nuevo' : 'mensajes nuevos'}` : null,
              unreadNotifications > 0 ? `${unreadNotifications} ${unreadNotifications === 1 ? 'aviso sin leer' : 'avisos sin leer'}` : null,
            ]
              .filter(Boolean)
              .join(' · '),
    },
  ]

  const httpStatus = (history.error as { response?: { status?: number } } | null)?.response?.status

  let hero
  if (history.isLoading) {
    hero = <HeroSkeleton />
  } else if (history.error) {
    hero = (
      <Alert variant="error">
        <AlertCircle aria-hidden="true" />
        <AlertTitle>{httpStatus === 400 ? 'Tu cuenta no está vinculada a un docente' : 'No pudimos cargar tu pago'}</AlertTitle>
        <AlertDescription>
          <p>
            {httpStatus === 400
              ? 'Contacta al administrador para que vincule tu cuenta con tu registro de docente.'
              : 'Tus datos no se modificaron. Inténtalo de nuevo en unos segundos.'}
          </p>
        </AlertDescription>
        {httpStatus !== 400 && (
          <AlertAction>
            <Button variant="outline" size="sm" loading={history.isFetching} onClick={() => void history.refetch()}>
              <RotateCw aria-hidden="true" />
              Reintentar
            </Button>
          </AlertAction>
        )}
      </Alert>
    )
  } else if (!latest) {
    hero = <EmptyHero label={progress.label} />
  } else {
    hero = <PaymentHero month={latest} months={months} />
  }

  const showProgress = Boolean(latest)

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={`Hola, ${firstName(user?.full_name)}`}
        description={capitalize(MONTH_NAMES_LONG.format(now))}
      />
      <div className="space-y-4">
        {hero}
        {showProgress && (
          <p className="flex items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm text-foreground">
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${TONE_DOT[progress.state === 'published' ? 'success' : progress.state === 'open' ? 'info' : 'warning']}`} />
            {progress.label}
          </p>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="gap-3 p-4 sm:p-6" render={<section aria-labelledby="home-pending-heading" />}>
            <div className="flex items-center justify-between gap-2">
              <h3 id="home-pending-heading" className="text-base font-semibold text-foreground">
                Pendientes
              </h3>
              {pending.length > 0 && <StatusBadge tone="warning">{pending.length}</StatusBadge>}
            </div>
            {pending.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CircleCheck aria-hidden="true" className="size-4 text-success-foreground" />
                Estás al día: no tienes nada pendiente.
              </p>
            ) : (
              <ul className="divide-y">
                {pending.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${TONE_DOT[item.tone === 'warning' ? 'warning' : 'info']}`} />
                    <span className="min-w-0 flex-1 text-sm">
                      <b className="block font-medium text-foreground">{item.title}</b>
                      <span className="text-muted-foreground">{item.meta}</span>
                    </span>
                    <Button variant="outline" size="sm" render={<Link to={item.to} />}>
                      {item.cta}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Spaces links={spaces} />
        </div>
      </div>
    </div>
  )
}
