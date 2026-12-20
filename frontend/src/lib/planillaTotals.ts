// Totals of the planilla preview, split so each figure says what it includes (UX wave 1, S5 / FIN H12).

export interface TeacherTotalAmounts {
  total_payment: number
  retention_amount?: number
  final_payment?: number
}

const cents = (value: number) => Math.round(value * 100) / 100

/**
 * `net` is what the planilla pays (after the RC-IVA retention): the server's total. The retention is the sum of the
 * teachers' retentions and the gross is the net plus that retention.
 */
export function planillaTotals(net: number, teachers: TeacherTotalAmounts[]): { net: number; retention: number; gross: number } {
  const retention = cents(teachers.reduce((sum, teacher) => sum + (teacher.retention_amount ?? 0), 0))
  return { net: cents(net), retention, gross: cents(net + retention) }
}
