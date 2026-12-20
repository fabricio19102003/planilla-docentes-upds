import { AlertTriangle } from 'lucide-react'

import { Alert, AlertDescription } from '@/components/ui/alert'

export interface ConfirmDetails {
  rows?: Array<{ label: string; value: string }>
  /** Names (teachers, records…) the action touches, listed in a scrollable block under the rows. */
  items?: string[]
  consequence?: string | null
  warning?: string | null
}

/** Body shared by ConfirmActionDialog and ConfirmAlertDialog: summary rows, warning and consequence. */
export function ConfirmSummaryDetails({ rows = [], items = [], consequence, warning }: ConfirmDetails) {
  return (
    <div className="space-y-4">
      {rows.length > 0 && (
        <dl className="divide-y rounded-lg border bg-muted/40 text-sm">
          {rows.map((row) => (
            <div key={row.label} className="flex items-start justify-between gap-4 px-3 py-2">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="text-right font-medium text-foreground tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {items.length > 0 && (
        <ul
          aria-label="Afectados"
          className="max-h-40 divide-y overflow-y-auto rounded-lg border bg-background px-3 text-sm"
        >
          {items.map((item, index) => (
            <li key={`${item}-${index}`} className="py-1.5">{item}</li>
          ))}
        </ul>
      )}

      {warning && (
        <Alert variant="warning">
          <AlertTriangle />
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      )}

      {consequence && <p className="text-sm text-foreground">{consequence}</p>}
    </div>
  )
}
