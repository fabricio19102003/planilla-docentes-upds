import { Label } from '@/components/ui/label'
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { intensiveTermFilterItems } from '@/lib/intensiveTerms'

/** «Período» filter of the intensive courses: the periods that have courses instead of a code typed by hand (S4). */
export function TermFilterSelect({ id, value, courses, onChange }: {
  id: string
  /** Period code, empty for every period. */
  value: string
  courses: ReadonlyArray<{ term_code: string }> | undefined
  onChange: (termCode: string) => void
}) {
  const items = intensiveTermFilterItems(courses, value)
  return (
    <div>
      <Label htmlFor={id}>Período</Label>
      <Select value={value || 'all'} items={items} onValueChange={(next) => onChange(!next || next === 'all' ? '' : next)}>
        <SelectTrigger id={id}><SelectValue /></SelectTrigger>
        <SelectPopup>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectPopup>
      </Select>
    </div>
  )
}
