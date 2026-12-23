import { Bell } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useStudentUnreadCount } from '@/api/hooks/useStudentNotifications'
import { Button } from '@/components/ui/button'
import { useStudentT } from '@/i18n/student/useStudentLanguage'
import '@/styles/student/notifications.css'

/** Bell of the student header: unread count and a link to the history page. */
export function StudentNotificationBell() {
  const t = useStudentT()
  const { data: unread = 0 } = useStudentUnreadCount()
  return (
    <Button
      render={<Link to="/estudiante/notificaciones" />}
      variant="outline"
      size="icon"
      aria-label={unread > 0 ? t('notifications.bell.unread', { count: unread }) : t('notifications.bell')}
      className="spn-bell pointer-coarse:size-11 border-brand-foreground/30 bg-brand-foreground/10 text-brand-foreground hover:bg-brand-foreground/20 hover:text-brand-foreground"
    >
      <Bell aria-hidden="true" />
      {unread > 0 && <span aria-hidden="true" className="spn-badge">{unread > 9 ? '9+' : unread}</span>}
    </Button>
  )
}
