import { useNewSupportTickets } from '@/api/hooks/useSupport'
import { SidebarMenuBadge } from '@/components/ui/sidebar'

/** Tickets nobody has attended yet, on «Soporte», like the open financial tickets. */
export function SupportNewBadge() {
  const { data: fresh = 0 } = useNewSupportTickets()
  if (fresh <= 0) return null
  return (
    <SidebarMenuBadge className="right-7">
      <span aria-hidden="true">{fresh > 99 ? '99+' : fresh}</span>
      <span className="sr-only">{fresh === 1 ? '1 ticket de soporte nuevo' : `${fresh} tickets de soporte nuevos`}</span>
    </SidebarMenuBadge>
  )
}
