// Confirmation and result of the contract batch (UX wave 1, S4 / FIN H7). The figures come from the server preview,
// calculated with the same rules as the issuance, so what the confirmation says is what the batch does.

export interface BatchPreview {
  academic_period: string
  department: string
  total_teachers: number
  to_issue: number
  to_recover: number
  skipped: number
  skipped_items: Array<{ teacher_ci: string; teacher_name: string; reason: string }>
}

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)

/** Shown under «Todos los docentes». No count: only the server preview knows how many it will consider. */
export function batchAllScopeText(): string {
  return 'Se consideran todos los docentes, también los dados de baja (a ellos solo se les recuperan contratos ya emitidos). Antes de emitir verás cuántos reciben un contrato nuevo, cuántos se recuperan y cuántos se omiten por no tener carga o estar de baja.'
}

export function canConfirmBatch(preview: BatchPreview): boolean {
  return preview.to_issue + preview.to_recover > 0
}

export function buildBatchPreviewSummary(preview: BatchPreview) {
  const confirmLabel = preview.to_issue > 0
    ? `Emitir ${preview.to_issue} ${plural(preview.to_issue, 'contrato nuevo', 'contratos nuevos')}`
    : `Recuperar ${preview.to_recover} ${plural(preview.to_recover, 'contrato', 'contratos')}`
  return {
    title: `Emitir contratos del período ${preview.academic_period}`,
    confirmLabel,
    tone: 'default' as const,
    rows: [
      { label: 'Período', value: preview.academic_period },
      { label: 'Departamento', value: preview.department },
      { label: 'Docentes considerados', value: String(preview.total_teachers) },
      { label: 'A emitir (nuevos)', value: String(preview.to_issue) },
      { label: 'Se recuperan (ya emitidos)', value: String(preview.to_recover) },
      { label: 'Omitidos (sin carga o de baja)', value: String(preview.skipped) },
    ],
    items: preview.skipped_items.map((item) => `${item.teacher_name}: ${item.reason}`),
    consequence: 'Cada contrato nuevo queda en el historial inmutable y no se puede modificar; los ya emitidos solo se recuperan.',
    warning: null,
  }
}

type FigureTone = 'success' | 'warning' | 'neutral'

export function batchResultFigures(result: { issued_new?: number; recovered?: number; skipped?: number }) {
  const issued = result.issued_new ?? 0
  const recovered = result.recovered ?? 0
  const skipped = result.skipped ?? 0
  const figures: Array<{ label: string; tone: FigureTone }> = [
    { label: `${issued} nuevos`, tone: issued > 0 ? 'success' : 'neutral' },
    { label: `${recovered} recuperados`, tone: 'neutral' },
    { label: `${skipped} omitidos`, tone: skipped > 0 ? 'warning' : 'neutral' },
  ]
  return figures
}
