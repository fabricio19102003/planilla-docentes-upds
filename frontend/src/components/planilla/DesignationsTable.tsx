import { StatusBadge } from '@/components/shared/StatusBadge'
import { TableCard } from '@/components/shared/TableCard'
import { TONE_TEXT } from '@/components/shared/tones'
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { planillaRowNote } from '@/lib/closedDesignation'
import { cn } from '@/lib/utils'

import type { PlanillaDetail } from './planilla-types'

interface DesignationsTableProps {
  detail: PlanillaDetail
  searchTerm: string
}

export function DesignationsTable({ detail, searchTerm }: DesignationsTableProps) {
  return (
    <TableCard>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {['Docente', 'Materia', 'Grupo', 'Sem.'].map(h => <TableHead key={h}>{h}</TableHead>)}
          {['Hrs Base', 'Ausencias', 'Hrs a Pagar', 'Monto (Bs)'].map(h => <TableHead key={h} className="text-right">{h}</TableHead>)}
          <TableHead>Estado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {detail.detail
          .filter(row => {
            if (!searchTerm) return true
            const term = searchTerm.toLowerCase()
            return row.teacher_name.toLowerCase().includes(term) || row.teacher_ci.includes(term)
          })
          .map((row) => (
            <TableRow key={`${row.teacher_ci}-${row.subject}-${row.group_code}`}>
              <TableCell className="max-w-[200px] truncate font-medium text-foreground">{row.teacher_name}</TableCell>
              <TableCell className="max-w-[180px] truncate">{row.subject}</TableCell>
              <TableCell className="text-muted-foreground">{row.group_code}</TableCell>
              <TableCell className="text-muted-foreground">{row.semester}</TableCell>
              <TableCell className="text-right tabular-nums">{row.base_monthly_hours}h</TableCell>
              <TableCell className={cn('text-right tabular-nums', row.absent_hours > 0 ? cn('font-medium', TONE_TEXT.destructive) : 'text-muted-foreground')}>
                {row.absent_hours > 0 ? `-${row.absent_hours}h` : '0h'}
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums text-foreground">{row.payable_hours}h</TableCell>
              {planillaRowNote(row) ? (
                <TableCell className="text-right text-muted-foreground">{planillaRowNote(row)}</TableCell>
              ) : (
                <TableCell className="text-right font-semibold tabular-nums text-foreground">
                  {(row.final_payment ?? row.calculated_payment).toLocaleString('es-BO', { minimumFractionDigits: 2 })}
                  {(row.retention_amount ?? 0) > 0 && <span className={cn('ml-1 text-xs font-medium', TONE_TEXT.destructive)}>(con retención)</span>}
                </TableCell>
              )}
              <TableCell>
                {!row.has_biometric ? (
                  <StatusBadge tone="warning">Sin Bio</StatusBadge>
                ) : row.absent_count > 0 ? (
                  <StatusBadge tone="destructive">{row.absent_count} falta(s)</StatusBadge>
                ) : (
                  <StatusBadge tone="success">Completo</StatusBadge>
                )}
              </TableCell>
            </TableRow>
          ))}
      </TableBody>
    </TableCard>
  )
}
