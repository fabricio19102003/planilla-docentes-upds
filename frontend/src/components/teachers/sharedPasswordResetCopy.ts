import type { ConfirmAlertSummary } from '@/components/shared/ConfirmAlertDialog'

export const SHARED_PASSWORD_CSV_NAME = 'claves-temporales-docentes.csv'

export function resetConfirmSummary(count: number): ConfirmAlertSummary {
  return {
    title: 'Generar claves temporales',
    confirmLabel: 'Generar y descargar CSV',
    rows: [{ label: 'Docentes afectados', value: String(count) }],
    consequence:
      'Cada docente recibe una clave temporal distinta y la compartida deja de funcionar para ellos. '
      + 'El CSV se descarga al confirmar: descárgalo ahora, no se puede volver a descargar.',
    warning: 'Si lo repites antes de que ingresen, las claves del CSV anterior dejan de servir.',
  }
}

export function resetDoneMessage(count: number): string {
  const subject = count === 1 ? 'la clave de 1 docente' : `las claves de ${count} docentes`
  return `Se descargó el CSV con ${subject}. Guárdalo ahora: no se puede volver a descargar. Cada docente entra con su CI y cambia la clave la primera vez.`
}
