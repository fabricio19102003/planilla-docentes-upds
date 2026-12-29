import { LayoutGrid, Table as TableIcon } from 'lucide-react'

import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control'
import type { InboxView } from '@/lib/reenrollmentBoard'

/** «Tablero» or «Tabla» for a list of tickets. */
export function ViewSwitch({ label, view, onChange }: { label: string; view: InboxView; onChange: (view: InboxView) => void }) {
  return (
    <SegmentedControl aria-label={label}>
      <SegmentedControlItem aria-pressed={view === 'board'} data-pressed={view === 'board' ? '' : undefined}
        onClick={() => onChange('board')}><LayoutGrid aria-hidden="true" />Tablero</SegmentedControlItem>
      <SegmentedControlItem aria-pressed={view === 'table'} data-pressed={view === 'table' ? '' : undefined}
        onClick={() => onChange('table')}><TableIcon aria-hidden="true" />Tabla</SegmentedControlItem>
    </SegmentedControl>
  )
}
