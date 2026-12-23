import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

export interface PeriodSelectProps {
  id: string
  /** Period in use, e.g. «II/2026». */
  value: string
  /** Periods to offer, newest first; the one in use is added when it is missing. */
  periods: readonly string[]
  /** Period that is active in the settings: it is marked in the list. */
  activePeriod?: string | null
  onChange: (period: string) => void
  label?: string
  required?: boolean
  disabled?: boolean
  className?: string
}

/** Choose the academic period among the ones that exist instead of typing it (S4). */
export function PeriodSelect({
  id, value, periods, activePeriod, onChange, label = 'Período', required = false, disabled = false, className,
}: PeriodSelectProps) {
  const options = periods.includes(value) || !value ? [...periods] : [...periods, value]
  const items = options.map((period) => ({ value: period, label: period === activePeriod ? `${period} · activo` : period }))
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={id}>{label}{required ? ' *' : ''}</Label>
      <Select value={value || null} items={items} disabled={disabled} onValueChange={(next) => { if (next) onChange(next) }}>
        <SelectTrigger id={id}><SelectValue placeholder="Elige el período" /></SelectTrigger>
        <SelectPopup>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectPopup>
      </Select>
    </div>
  )
}
