// Pure helpers for the "Exámenes" entry points: SIPAD asks the backend for a one-time URL of the exam system.
export const EXAMS_STAFF_PATH = '/examenes'
export const EXAMS_DOCENTE_PATH = '/portal/examenes'
export const EXAMS_STUDENT_PATH = '/estudiante/examenes'

export const EXAMS_UNAVAILABLE_MESSAGE =
  'El acceso al sistema de exámenes todavía no está configurado. Avisa al administrador de UPDS Cobija.'
export const EXAMS_FAILED_MESSAGE = 'No pudimos abrir el sistema de exámenes. Inténtalo de nuevo en unos minutos.'
export const EXAMS_UNREACHABLE_MESSAGE =
  'El sistema de exámenes no está disponible en este momento. Inténtalo de nuevo en unos minutos.'

/** Short timeout of the reachability probe: the ticket lives 60 seconds, the person should not wait for a dead server. */
export const EXAMS_PROBE_TIMEOUT_MS = 4000
/** Session-scoped stamp of the last handoff; a page reached again within the window was reached with Back. */
export const EXAMS_SENT_KEY = 'sipad.exams.sent'
export const EXAMS_BACK_WINDOW_MS = 60_000

export type ExamsHandoffFailure = 'unavailable' | 'unreachable' | 'failed'

/** The exam system did not answer the probe: it is down or not reachable from this network. */
export class ExamsUnreachableError extends Error {
  constructor() {
    super('The exam system is not reachable')
    this.name = 'ExamsUnreachableError'
  }
}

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

/** 503 means the integration is not configured on the server; an unanswered probe means it is down; anything else is a plain failure. */
export function examsHandoffFailure(error: unknown): ExamsHandoffFailure {
  if (error instanceof ExamsUnreachableError) return 'unreachable'
  return (error as { response?: { status?: number } } | null | undefined)?.response?.status === 503
    ? 'unavailable'
    : 'failed'
}

export function staffExamsMessage(error: unknown): string {
  const failure = examsHandoffFailure(error)
  if (failure === 'unavailable') return EXAMS_UNAVAILABLE_MESSAGE
  return failure === 'unreachable' ? EXAMS_UNREACHABLE_MESSAGE : EXAMS_FAILED_MESSAGE
}

/** Origin of the exam system carried by the handoff URL; the ticket (in the fragment) is never part of it. */
export function examsOrigin(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Whether the exam system answers: a `no-cors` request to its origin settles with an opaque response for any HTTP
 * status and rejects when the server is down, refuses or does not answer in time.
 */
export async function probeExamsOrigin(
  url: string,
  fetchImpl: (input: string, init: RequestInit) => Promise<unknown> = (input, init) => fetch(input, init),
  timeoutMs: number = EXAMS_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  const origin = examsOrigin(url)
  if (!origin) return false
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    await fetchImpl(`${origin}/`, { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

type SentStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The tab storage, or null when the browser blocks it. */
export function browserSession(): SentStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

export function markHandoffSent(storage: SentStorage | null, now: number = Date.now()): void {
  try {
    storage?.setItem(EXAMS_SENT_KEY, String(now))
  } catch {
    // A blocked storage only means Back cannot be recognised; the redirect still works.
  }
}

export function clearHandoffSent(storage: SentStorage | null): void {
  try {
    storage?.removeItem(EXAMS_SENT_KEY)
  } catch {
    // See markHandoffSent.
  }
}

/** True when a handoff left this tab less than a minute ago: the page was reached again with Back. */
export function wasHandoffSentRecently(
  storage: SentStorage | null,
  now: number = Date.now(),
  windowMs: number = EXAMS_BACK_WINDOW_MS,
): boolean {
  try {
    const sentAt = Number(storage?.getItem(EXAMS_SENT_KEY))
    return Number.isFinite(sentAt) && sentAt > 0 && sentAt <= now && now - sentAt < windowMs
  } catch {
    return false
  }
}

/** The optional continuity claims of the ticket: the theme on screen and, for students, the portal language. */
export function handoffHints(input: { dark: boolean; lang?: string }): { theme: 'light' | 'dark'; lang?: 'es' | 'pt-BR' } {
  const theme = input.dark ? 'dark' : 'light'
  return input.lang === 'es' || input.lang === 'pt-BR' ? { theme, lang: input.lang } : { theme }
}
