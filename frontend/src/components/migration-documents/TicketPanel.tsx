import { Ticket } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { boliviaDate, boliviaTime, readFields, ticketTitle, type ReviewQueueItem } from '@/lib/migrationReviewQueue'

/** Why a person has to decide this document and, if it was read automatically, what was read against what is registered. */
export function TicketPanel({ item }: { item: ReviewQueueItem }) {
  const { ticket, verification } = item
  if (!ticket) return null
  return (
    <section aria-labelledby="ticket-heading" className="grid min-w-0 gap-2 rounded-lg border border-warning/32 bg-warning/6 p-2.5 text-[0.8125rem] wrap-anywhere">
      <h4 id="ticket-heading" className="m-0 flex items-start gap-1.5 text-sm font-semibold">
        <Ticket aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        {ticketTitle(ticket.origin)}
      </h4>
      {ticket.reasons.length > 0 && (
        <ul aria-label="Motivos del ticket" className="m-0 grid list-disc gap-0.5 pl-5">
          {ticket.reasons.map((reason) => <li key={reason.code}>{reason.label}</li>)}
        </ul>
      )}
      {ticket.note && <p className="m-0 whitespace-pre-line"><b>Nota:</b> {ticket.note}</p>}
      <p className="m-0 text-xs text-muted-foreground">Abierto el {boliviaDate(ticket.opened_at)} a las {boliviaTime(ticket.opened_at)}</p>
      {verification && (
        <div role="group" aria-label="Datos leídos del documento" className="grid gap-1.5 border-t border-warning/32 pt-2">
          <b>Datos leídos del documento</b>
          <dl className="m-0 grid gap-1.5">
            {readFields(item, verification.extracted).map((field) => (
              <div key={field.label} className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-2">
                <dt className="text-muted-foreground">{field.label}</dt>
                <dd className="m-0">
                  <span className={field.read === null ? 'text-muted-foreground italic' : 'font-medium'}>{field.read ?? 'No se leyó'}</span>
                  {field.uncertain && <Badge variant="warning" className="ml-1.5">Dudoso</Badge>}
                  {field.registered && <span className="block text-xs text-muted-foreground">Registrado: {field.registered}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  )
}
