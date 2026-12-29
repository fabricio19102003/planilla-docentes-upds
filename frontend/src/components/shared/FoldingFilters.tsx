import { ChevronDown, ListFilter } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A page's filters; on phones they fold behind one button that says how many are set. */
export function FoldingFilters({ id, count, className, children }: {
  id: string; count: number; className?: string; children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border">
      <Button variant="ghost" className="w-full justify-between rounded-lg px-3 sm:hidden" aria-expanded={open} aria-controls={id}
        onClick={() => setOpen((value) => !value)}>
        <span className="flex items-center gap-2"><ListFilter aria-hidden="true" />Filtros{count > 0 && ` (${count})`}</span>
        <ChevronDown aria-hidden="true" className={cn('transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} />
      </Button>
      <div id={id} role="search" className={cn('grid gap-3 p-4', className, open ? 'max-sm:border-t' : 'max-sm:hidden')}>{children}</div>
    </div>
  )
}
