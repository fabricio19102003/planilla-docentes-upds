import { Bell, BellRing, BookmarkCheck, BookOpenCheck, CalendarClock, CalendarX, CheckCheck, ChevronRight, Clock, FileText, Hourglass, Send, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'

import {
  useStudentMarkAllRead,
  useStudentMarkRead,
  useStudentNotifications,
  type StudentNotification,
} from '@/api/hooks/useStudentNotifications'
import { EmptyState } from '@/components/shared/EmptyState'
import { PageHeader } from '@/components/shared/PageHeader'
import { Eyebrow } from '@/components/student/Eyebrow'
import { StudentPushOptIn } from '@/components/student/StudentPushOptIn'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useStudentLanguage } from '@/i18n/student/useStudentLanguage'
import { formatNotificationTime, safeNotificationPath } from '@/lib/pushNotifications'
import { notificationKind, type NotificationKind } from '@/lib/studentNotifications'
import '@/styles/student/history.css'
import '@/styles/student/notifications.css'

const ICONS: Record<NotificationKind, LucideIcon> = {
  saved: BookmarkCheck, review: Hourglass, payment: Wallet, sent: Send, released: CalendarX, deadline: CalendarClock,
  confirmed: BookOpenCheck, document: FileText, observed: TriangleAlert, general: Bell,
}

/** `/estudiante/notificaciones`: the history of every notice sent to the student, with mark as read. */
export function StudentNotificationsPage() {
  const { t, lang } = useStudentLanguage()
  const notifications = useStudentNotifications()
  const markRead = useStudentMarkRead()
  const markAllRead = useStudentMarkAllRead()
  const items = notifications.data ?? []
  const unread = items.filter((item) => !item.is_read).length
  const locale = lang === 'pt-BR' ? 'pt-BR' : 'es-BO'
  const markFailed = markRead.isError || markAllRead.isError

  const open = (item: StudentNotification) => {
    if (!item.is_read && !markRead.isPending) markRead.mutate(item.id)
  }

  return (
    <>
      <PageHeader
        as="h1"
        className="sp-hist-head"
        breadcrumb={<Eyebrow icon={<BellRing />}>{unread > 0 ? t('notifications.unreadCount', { count: unread }) : t('notifications.allRead')}</Eyebrow>}
        title={t('notifications.title')}
        description={t('notifications.lead')}
        actions={
          unread > 0 && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full gap-2 sm:w-auto"
              disabled={markAllRead.isPending}
              onClick={() => markAllRead.mutate()}
            >
              <CheckCheck aria-hidden="true" />
              {markAllRead.isPending ? t('notifications.marking') : t('notifications.markAll')}
            </Button>
          )
        }
      />

      <StudentPushOptIn />

      {markFailed && (
        <Alert variant="error" role="alert">
          <AlertDescription className="text-destructive-foreground">{t('notifications.markError')}</AlertDescription>
        </Alert>
      )}

      {notifications.isError && (
        <Alert variant="error" role="alert">
          <AlertDescription className="text-destructive-foreground">{t('notifications.loadError')}</AlertDescription>
          <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void notifications.refetch()}>
            {t('notifications.retry')}
          </Button>
        </Alert>
      )}

      {!notifications.isError && !notifications.data && (
        <div role="status" aria-label={t('notifications.loading')} className="space-y-3">
          {[0, 1, 2].map((index) => <Skeleton key={index} className="h-20 w-full rounded-2xl" />)}
        </div>
      )}

      {notifications.data && items.length === 0 && (
        <EmptyState illustration="empty-inbox" icon={Bell} title={t('notifications.empty')} description={t('notifications.emptyText')} />
      )}

      {items.length > 0 && (
        <ul className="spn-list" aria-label={t('notifications.title')}>
          {items.map((item) => {
            const path = safeNotificationPath(item.url, window.location.origin, 'student')
            const Icon = ICONS[notificationKind(item.notification_type)]
            const content = (
              <>
                <span aria-hidden="true" className="spn-chip"><Icon /></span>
                <span className="spn-body">
                  <span className="spn-title">
                    {item.title}
                    {!item.is_read && <span className="spn-pill">{t('notifications.unread')}</span>}
                  </span>
                  <span className="spn-message">{item.message}</span>
                  <time className="spn-time" dateTime={item.created_at}>
                    <Clock aria-hidden="true" className="size-3" />
                    {formatNotificationTime(item.created_at, locale)}
                  </time>
                </span>
                {path && <ChevronRight aria-hidden="true" className="spn-go" />}
              </>
            )
            return (
              <li key={item.id} className="spn-item" data-unread={!item.is_read}>
                {path ? (
                  <Link to={path} className="spn-row" onClick={() => open(item)}>{content}</Link>
                ) : (
                  <button type="button" className="spn-row" aria-disabled={item.is_read} onClick={() => open(item)}>{content}</button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
