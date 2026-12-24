import { useOpenFinancialTickets } from '@/api/hooks/useFinancialTickets'
import { SidebarMenuBadge } from '@/components/ui/sidebar'
import { openTicketsLabel } from '@/lib/financialTickets'

/** Open financial tickets on their nav entry, like the unread messages one. */
export function OpenTicketsBadge() {
  const { data: open = 0 } = useOpenFinancialTickets()
  if (open <= 0) return null
  // The accordion list overflows its panel by its own indent, so the badge steps back inside it.
  return (
    <SidebarMenuBadge className="right-7">
      <span aria-hidden="true">{open > 99 ? '99+' : open}</span>
      <span className="sr-only">{openTicketsLabel(open)}</span>
    </SidebarMenuBadge>
  )
}
