// Pure helpers for the "Exámenes" entry points: SIPAD asks the backend for a one-time URL of the exam system.
export const EXAMS_STAFF_PATH = '/examenes'
export const EXAMS_DOCENTE_PATH = '/portal/examenes'
export const EXAMS_STUDENT_PATH = '/estudiante/examenes'

export const EXAMS_UNAVAILABLE_MESSAGE =
  'El acceso al sistema de exámenes todavía no está configurado. Avisa al administrador de UPDS Cobija.'
export const EXAMS_FAILED_MESSAGE = 'No pudimos abrir el sistema de exámenes. Inténtalo de nuevo en unos minutos.'

export type ExamsHandoffFailure = 'unavailable' | 'failed'

/** The URL to open, or null when the answer is not an http(s) address (never navigate to anything else). */
export function examsHandoffUrl(data: unknown): string | null {
  const url = (data as { url?: unknown } | null | undefined)?.url
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

/** 503 means the integration is not configured on the server; anything else is a plain failure. */
export function examsHandoffFailure(error: unknown): ExamsHandoffFailure {
  return (error as { response?: { status?: number } } | null | undefined)?.response?.status === 503
    ? 'unavailable'
    : 'failed'
}

export function staffExamsMessage(error: unknown): string {
  return examsHandoffFailure(error) === 'unavailable' ? EXAMS_UNAVAILABLE_MESSAGE : EXAMS_FAILED_MESSAGE
}
