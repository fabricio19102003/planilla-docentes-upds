import type { DesignationChangeTeacherImpact } from '@/api/types'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatBs, impactRows, impactTotals } from '@/lib/teacherChangeState'

export function ImpactTable({ teachers, caption }: { teachers: DesignationChangeTeacherImpact[]; caption: string }) {
  const rows = impactRows(teachers)
  const totals = impactTotals(teachers)
  if (!rows.length) return <p className="text-sm text-muted-foreground">No cambia lo que cobra ningún docente en ese mes.</p>
  return (
    // The base Table already scrolls horizontally; the min width makes it scroll instead of squeezing.
    <Table className="min-w-[40rem]">
      <caption className="sr-only">{caption}</caption>
      <TableHeader>
        <TableRow>
          <TableHead>Docente</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead className="text-right">Horas antes</TableHead>
          <TableHead className="text-right">Horas después</TableHead>
          <TableHead className="text-right">Antes</TableHead>
          <TableHead className="text-right">Después</TableHead>
          <TableHead className="text-right">Diferencia</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={`${row.teacher_ci}-${row.activity}`}>
            <TableCell className="font-medium">{row.teacher_name}</TableCell>
            <TableCell>{row.activity === 'theory' ? 'Teoría' : 'Práctica'}</TableCell>
            <TableCell className="text-right tabular-nums">{row.hours_before}</TableCell>
            <TableCell className="text-right tabular-nums">{row.hours_after}</TableCell>
            <TableCell className="text-right tabular-nums">{formatBs(row.amount_before)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatBs(row.amount_after)}</TableCell>
            <TableCell className={`text-right tabular-nums ${row.amount_delta < 0 ? 'text-destructive-foreground' : row.amount_delta > 0 ? 'text-success-foreground' : ''}`}>
              {row.amount_delta > 0 ? '+' : ''}{formatBs(row.amount_delta)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={4}>Total</TableCell>
          <TableCell className="text-right tabular-nums">{formatBs(totals.before)}</TableCell>
          <TableCell className="text-right tabular-nums">{formatBs(totals.after)}</TableCell>
          <TableCell className="text-right tabular-nums">{totals.delta > 0 ? '+' : ''}{formatBs(totals.delta)}</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  )
}
