import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CONCEPT_ITEMS } from '@/lib/payments'

const NONE = 'none'
const ITEMS = [{ value: NONE, label: 'Sin concepto' }, ...CONCEPT_ITEMS]

/** The concept a plantilla charges. `null` is «Sin concepto». */
export function ConceptSelect({ label, value, disabled, onChange }: {
  label: string; value: string | null; disabled?: boolean; onChange: (concept: string | null) => void
}) {
  return (
    <Select value={value ?? NONE} items={ITEMS} disabled={disabled}
      onValueChange={(next) => { if (next && next !== (value ?? NONE)) onChange(next === NONE ? null : next) }}>
      <SelectTrigger aria-label={label} size="sm" className="w-56 max-w-full max-sm:w-40"><SelectValue /></SelectTrigger>
      <SelectPopup>{ITEMS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectPopup>
    </Select>
  )
}
