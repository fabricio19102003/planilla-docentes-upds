// Pure helpers of the curriculum prerequisites import (types of the API and the wording of the dialog). No React, so they run under node --test.

export interface PrerequisiteRow {
  subject_code: string
  subject_name: string
  required_code: string
  required_name: string
}

export interface PrerequisiteList {
  plan_id: number
  count: number
  items: PrerequisiteRow[]
}

export interface PrerequisiteRowError {
  row: number
  message: string
}

export interface PrerequisitePreview {
  file_sha256: string
  rows: number
  valid_rows: number
  error_count: number
  /** At most 200; `error_count` has the real total. */
  errors: PrerequisiteRowError[]
  /** Prerequisites the plan has today; applying replaces them. */
  current: number
}

export interface PrerequisiteApplied {
  file_sha256: string
  count: number
  removed: number
}

/** The file can be applied only when it was reviewed and every row is valid. */
export function canApplyPrerequisites(preview: PrerequisitePreview | null): boolean {
  return preview !== null && preview.error_count === 0
}

/** What the preview says about the file, in one sentence. */
export function previewSummary(preview: PrerequisitePreview): string {
  if (preview.error_count > 0) {
    return `${preview.error_count} fila(s) con errores de ${preview.rows}. Corrige el archivo y vuelve a revisarlo: no se carga nada hasta que todas las filas sean válidas.`
  }
  const replaces = preview.current > 0 ? ` Reemplaza las ${preview.current} que hay hoy.` : ''
  return `${preview.valid_rows} correlatividad(es) válidas de ${preview.rows} fila(s).${replaces}`
}

/** When the list of errors was cut at 200. */
export function hiddenErrors(preview: PrerequisitePreview): number {
  return Math.max(0, preview.error_count - preview.errors.length)
}

export function appliedSummary(result: PrerequisiteApplied): string {
  const removed = result.removed > 0 ? ` (reemplazó ${result.removed})` : ''
  return `Se cargaron ${result.count} correlatividad(es)${removed}.`
}

/** The count shown next to the button of the curriculum page. */
export function prerequisitesLabel(count: number | undefined): string {
  if (count === undefined) return 'Correlatividades'
  return `Correlatividades (${count})`
}
