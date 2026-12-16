import type { DesignationTeacherCredential } from '@/api/types'

function csvCell(value: string): string {
  // A leading = + - @ (or a tab or CR before one) makes spreadsheets evaluate the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function teacherCredentialsCsv(credentials: DesignationTeacherCredential[]): string {
  const rows = [['CI', 'Nombre', 'Clave temporal'], ...credentials.map((c) => [c.ci, c.full_name, c.temporary_password])]
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
