import { Button } from '@/components/ui/button'

export interface PaginationFooterProps {
  page: number
  totalPages: number
  onPageChange: (page: number) => void
  /** What is paged, for the screen readers: «Página 2 de 3» is read inside this region. */
  label?: string
}

/** «Página 2 de 3» with Anterior / Siguiente, the footer every paged list of the admin screens shares. */
export function PaginationFooter({ page, totalPages, onPageChange, label = 'Paginación' }: PaginationFooterProps) {
  if (totalPages <= 1) return null
  return (
    <nav aria-label={label} className="flex items-center justify-between">
      <p className="text-sm text-muted-foreground tabular-nums">Página {page} de {totalPages}</p>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>
          Anterior
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPageChange(Math.min(totalPages, page + 1))}>
          Siguiente
        </Button>
      </div>
    </nav>
  )
}
