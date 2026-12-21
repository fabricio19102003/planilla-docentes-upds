import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'

import { cn } from '@/lib/utils'

/** The button inside a sortable table heading; the arrow shows the direction of the column in force (the `th` carries `aria-sort`). */
export function SortButton({ label, dir, onClick }: { label: string; dir: 'asc' | 'desc' | null; onClick: () => void }) {
  const Arrow = dir === null ? ChevronsUpDown : dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <button type="button" onClick={onClick}
      className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 uppercase tracking-wide outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-info/40">
      {label}<Arrow aria-hidden className={cn('size-3.5', dir === null && 'opacity-50')} />
    </button>
  )
}
