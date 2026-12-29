// Staff side of the payments (enrollment-order S2-S4): concepts per period, plantilla mapping and the joint report import.

import { paymentPeriodPayload, type ReenrollmentWindow } from './reenrollmentState.ts'

export type AppliesTo = 'plan' | 'todos' | 'asignados'

export interface PaymentPeriod { year: number; period: number }

export interface PaymentConcept {
  code: string
  label: string
  /** Per cuota. */
  amount: number
  cuotas: number
  total: number
  active: boolean
  applies_to: AppliesTo
}

export interface ConceptList extends PaymentPeriod { items: PaymentConcept[] }

export interface PlantillaItem {
  plantilla: string
  rows: number
  concept: string | null
  /** Guessed from the name; never stored by itself. */
  suggestion: string | null
  intensive: boolean
}

export interface PlantillaList extends PaymentPeriod { items: PlantillaItem[] }

export interface CutPeriod extends PaymentPeriod {
  is_complete: boolean
  unmapped_plantillas: string[]
  /** Concept guessed from each unmapped name; absent in a cut stored before it was added. */
  unmapped_suggestions?: Record<string, string | null>
  missing_plantillas: { plantilla: string; concept: string }[]
  /** Waiting requests whose payment is in a plantilla without a concept; absent in a cut stored before it was added. */
  waiting_mapping?: number
}

export type CutEffects = Record<string, number>

export interface CutSummary {
  files: { name: string; rows: number }[]
  rows: number
  new: number
  updated: number
  newly_paid: number
  alerts: { documento: string; codigo_cuota: string; estado: string }[]
  alerts_count: number
  unknown_documents: string[]
  unknown_documents_count: number
  periods: CutPeriod[]
  effects: CutEffects
  /** The files are older than the last cut imported. */
  older_than_last_cut?: boolean
}

export interface CutPreview extends CutSummary { digest: string }
export interface CutResult extends CutSummary { batch_id: number; imported_at: string; already_applied: boolean }

// ── Period ───────────────────────────────────────────────────────────────────

export function paymentPeriodFromParams(params: URLSearchParams): PaymentPeriod | null {
  const found = paymentPeriodPayload(params.get('year') ?? '', params.get('period') ?? '')
  return found && found.year !== null && found.period !== null ? { year: found.year, period: found.period } : null
}

export function defaultPaymentPeriod(windows: Pick<ReenrollmentWindow, 'is_open' | 'payment_config'>[] | undefined, today: string): PaymentPeriod {
  const configured = (windows ?? []).filter((window) => window.payment_config?.year != null && window.payment_config.period != null)
  const config = (configured.find((window) => window.is_open) ?? configured[0])?.payment_config
  if (config) return { year: config.year!, period: config.period! }
  const [year, month] = today.split('-').map(Number)
  return { year, period: month < 7 ? 1 : 2 }
}

export function paymentPeriodName({ year, period }: PaymentPeriod): string {
  return `Año ${year} · Período ${period}`
}

/** «Plantillas» of one period, or of the default one while it is not known. */
export function plantillasPath(period?: { year: number | null; period: number | null } | null): string {
  const chosen = period?.year != null && period.period != null ? `&year=${period.year}&period=${period.period}` : ''
  return `/payments?tab=plantillas${chosen}`
}

// ── Concepts ─────────────────────────────────────────────────────────────────

export const MAX_CUOTAS = 12
const CHARGE_CODES = ['carnet_universitario', 'rotacion']

const CONCEPT_LABELS: Record<string, string> = {
  sin_beca: 'Sin beca', beca_desafio: 'Beca Desafío', beca_fundador: 'Beca Fundador',
  dif_20: 'Diferenciado 20%', dif_50: 'Diferenciado 50%',
  reprobada_1: '1 materia reprobada', reprobada_2: '2 materias reprobadas', reprobada_3: '3 materias reprobadas',
  carnet_universitario: 'Carnet universitario', rotacion: 'Rotación', otro: 'Otro cobro',
}

/** Plantillas that are not part of the enrollment: it has no price (`amount` 0), so the prices screen leaves it out. */
const OTHER_CONCEPT = 'otro'

export const CONCEPT_ITEMS = Object.entries(CONCEPT_LABELS).map(([value, label]) => ({ value, label }))

export const APPLIES_TO_ITEMS: { value: AppliesTo; label: string }[] = [
  { value: 'todos', label: 'A todos los estudiantes' },
  { value: 'asignados', label: 'Solo a quien Finanzas suscriba' },
]

export function conceptLabel(code: string | null): string {
  return code === null ? 'Sin concepto' : CONCEPT_LABELS[code] ?? code
}

export function isChargeConcept(code: string): boolean {
  return CHARGE_CODES.includes(code)
}

export function appliesToLabel(value: AppliesTo): string {
  return value === 'plan' ? 'Según el plan elegido' : APPLIES_TO_ITEMS.find((item) => item.value === value)!.label
}

export function conceptGroups(items: PaymentConcept[]): { title: string; items: PaymentConcept[] }[] {
  const reprobada = (item: PaymentConcept) => item.code.startsWith('reprobada_')
  const priced = items.filter((item) => item.code !== OTHER_CONCEPT)
  return [
    { title: 'Planes del semestre', items: priced.filter((item) => !reprobada(item) && !isChargeConcept(item.code)) },
    { title: 'Materias reprobadas', items: priced.filter(reprobada) },
    { title: 'Cargos adicionales', items: priced.filter((item) => isChargeConcept(item.code)) },
  ].filter((group) => group.items.length > 0)
}

export interface ConceptForm { amount: string; cuotas: string; active: boolean; applies_to: AppliesTo }

export type ConceptPatch = Partial<Pick<PaymentConcept, 'amount' | 'cuotas' | 'active' | 'applies_to'>>

const AMOUNT = /^\d{1,8}([.,]\d{1,2})?$/

function toAmount(value: string): number {
  return Number(value.trim().replace(',', '.'))
}

export function conceptForm(concept: PaymentConcept): ConceptForm {
  return { amount: String(concept.amount), cuotas: String(concept.cuotas), active: concept.active, applies_to: concept.applies_to }
}

export function conceptProblem(form: ConceptForm): string | null {
  if (!AMOUNT.test(form.amount.trim()) || toAmount(form.amount) <= 0) return 'El monto debe ser mayor que cero, con dos decimales como máximo'
  const cuotas = Number(form.cuotas)
  if (!/^\d+$/.test(form.cuotas.trim()) || cuotas < 1 || cuotas > MAX_CUOTAS) return `Las cuotas van de 1 a ${MAX_CUOTAS}`
  return null
}

/** Only what changed; null when nothing did. */
export function conceptPatch(concept: PaymentConcept, form: ConceptForm): ConceptPatch | null {
  const patch: ConceptPatch = {}
  if (toAmount(form.amount) !== concept.amount) patch.amount = toAmount(form.amount)
  if (Number(form.cuotas) !== concept.cuotas) patch.cuotas = Number(form.cuotas)
  if (form.active !== concept.active) patch.active = form.active
  if (isChargeConcept(concept.code) && form.applies_to !== concept.applies_to) patch.applies_to = form.applies_to
  return Object.keys(patch).length > 0 ? patch : null
}

// ── Plantillas ───────────────────────────────────────────────────────────────

export function mappingSummary(items: PlantillaItem[]): string {
  if (items.length === 0) return 'Todavía no hay plantillas en este período'
  const own = items.filter((item) => !item.intensive)
  const missing = own.filter((item) => item.concept === null).length
  return missing === 0 ? 'Todas las plantillas tienen concepto' : `${missing} de ${own.length} plantillas sin concepto`
}

export function suggestedConcept(period: Pick<CutPeriod, 'unmapped_suggestions'>, plantilla: string): string | null {
  return period.unmapped_suggestions?.[plantilla] ?? null
}

/** Without a plantilla with a concept no request of the period is sent, whatever was paid. */
export function nothingMapped(items: Pick<PlantillaItem, 'concept' | 'intensive'>[]): boolean {
  return !items.some((item) => !item.intensive && item.concept !== null)
}

// ── Files and date ───────────────────────────────────────────────────────────

export const MAX_REPORT_FILES = 20
export const MAX_REPORT_BYTES = 10 * 1024 * 1024
export const MAX_REPORT_TOTAL_BYTES = 20 * 1024 * 1024

export function addReportFiles<T extends { name: string; size: number }>(current: T[], incoming: T[]): { files: T[]; problems: string[] } {
  const files = [...current]
  const problems: string[] = []
  for (const file of incoming) {
    if (!file.name.toLowerCase().endsWith('.xlsx')) problems.push(`«${file.name}» no es un archivo .xlsx`)
    else if (file.size > MAX_REPORT_BYTES) problems.push(`«${file.name}» supera el límite de 10 MB`)
    else if (files.some((known) => known.name === file.name && known.size === file.size)) continue
    else if (files.reduce((sum, known) => sum + known.size, file.size) > MAX_REPORT_TOTAL_BYTES) {
      problems.push(`«${file.name}» no entra: todos los archivos juntos no pueden pasar de 20 MB`)
    } else if (files.length === MAX_REPORT_FILES) {
      problems.push(`Sube como máximo ${MAX_REPORT_FILES} archivos a la vez`)
      break
    } else files.push(file)
  }
  return { files, problems }
}

export function reportDateProblem(date: string, today: string): string | null {
  if (!date) return 'Indica la fecha en que exportaste los archivos.'
  return date > today ? 'La fecha no puede ser futura.' : null
}

export function importBlockReason(files: unknown[], date: string, today: string): string | null {
  return files.length === 0 ? 'Agrega al menos un archivo del reporte.' : reportDateProblem(date, today)
}

export function cutForm(files: File[], reportDate: string, digest?: string): FormData {
  const form = new FormData()
  for (const file of files) form.append('files', file)
  form.append('report_date', reportDate)
  if (digest) form.append('digest', digest)
  return form
}

// ── Effects ──────────────────────────────────────────────────────────────────

export type EffectTone = 'destructive' | 'warning' | 'success' | 'info'

export interface EffectLine { id: string; count: number; tone: EffectTone; text: string }

type Words = [one: string, many: string]

function counted(count: number, [one, many]: Words): string {
  return `${count} ${count === 1 ? one : many}`
}

const opened = (title: string): Words => [`ticket «${title}» que se abre`, `tickets «${title}» que se abren`]
const closed = (title: string): Words => [`ticket «${title}» que se cierra solo`, `tickets «${title}» que se cierran solos`]

// In the order they are shown: what cannot be undone first.
const EFFECT_WORDS: Record<string, { tone: EffectTone; words: Words }> = {
  cupos_liberados: { tone: 'destructive', words: ['cupo liberado: se anula la solicitud de rematrícula sin pago', 'cupos liberados: se anulan las solicitudes de rematrícula sin pago'] },
  intensivo_anulados: { tone: 'destructive', words: ['solicitud de curso intensivo anulada por falta de pago', 'solicitudes de cursos intensivos anuladas por falta de pago'] },
  cupos_a_registro: { tone: 'warning', words: ['cupo con plazo vencido: no se libera, lo decide Registro', 'cupos con plazo vencido: no se liberan, los decide Registro'] },
  plan_distinto_abiertos: { tone: 'warning', words: opened('Plan distinto al elegido') },
  cobro_faltante_abiertos: { tone: 'warning', words: opened('Falta un cobro') },
  pago_fuera_de_plazo_abiertos: { tone: 'warning', words: opened('Pago fuera de plazo') },
  pago_sin_inscripcion_abiertos: { tone: 'warning', words: opened('Pago sin inscripción') },
  documento_vencido_abiertos: { tone: 'warning', words: opened('Documento vencido con pago') },
  intensivo_fuera_de_plazo: { tone: 'warning', words: ['pago de curso intensivo fuera de plazo', 'pagos de cursos intensivos fuera de plazo'] },
  intensivo_no_abierto: { tone: 'warning', words: opened('Curso no abierto') },
  intensivo_sin_inscripcion: { tone: 'warning', words: opened('Pago sin inscripción') },
  rematriculas_enviadas: { tone: 'success', words: ['rematrícula enviada a Registro', 'rematrículas enviadas a Registro'] },
  intensivo_inscritos: { tone: 'success', words: ['inscripción a curso intensivo', 'inscripciones a cursos intensivos'] },
  plan_distinto_resueltos: { tone: 'info', words: closed('Plan distinto al elegido') },
  cobro_faltante_resueltos: { tone: 'info', words: closed('Falta un cobro') },
}

/** Every effect that does something, in words. One the screen does not know yet is shown by its name, never hidden. */
export function effectLines(effects: CutEffects): EffectLine[] {
  const known = Object.keys(EFFECT_WORDS)
  const ids = [...known, ...Object.keys(effects).filter((id) => !known.includes(id))]
  return ids.filter((id) => (effects[id] ?? 0) > 0).map((id) => {
    const count = effects[id]
    const entry = EFFECT_WORDS[id]
    return entry
      ? { id, count, tone: entry.tone, text: counted(count, entry.words) }
      : { id, count, tone: 'info' as const, text: `${id.replaceAll('_', ' ')}: ${count}` }
  })
}

const TILES: { id: string; label: string; keys: string[] }[] = [
  { id: 'enviadas', label: 'Rematrículas enviadas', keys: ['rematriculas_enviadas'] },
  { id: 'liberados', label: 'Cupos liberados', keys: ['cupos_liberados'] },
  { id: 'registro', label: 'Plazos que decide Registro', keys: ['cupos_a_registro'] },
  { id: 'abiertos', label: 'Tickets que se abren', keys: ['plan_distinto_abiertos', 'cobro_faltante_abiertos', 'pago_fuera_de_plazo_abiertos', 'pago_sin_inscripcion_abiertos', 'documento_vencido_abiertos', 'intensivo_no_abierto', 'intensivo_sin_inscripcion'] },
  { id: 'cerrados', label: 'Tickets que se cierran', keys: ['plan_distinto_resueltos', 'cobro_faltante_resueltos'] },
  { id: 'inscritos', label: 'Inscripciones a cursos', keys: ['intensivo_inscritos'] },
  { id: 'anulados', label: 'Solicitudes de cursos anuladas', keys: ['intensivo_anulados'] },
]

export function effectTiles(effects: CutEffects): { id: string; label: string; value: number }[] {
  return TILES.map(({ id, label, keys }) => ({ id, label, value: keys.reduce((sum, name) => sum + (effects[name] ?? 0), 0) }))
}

export function destructiveWarning(effects: CutEffects): string | null {
  const seats = effects.cupos_liberados ?? 0
  const requests = effects.intensivo_anulados ?? 0
  const parts = [
    seats > 0 && `se ${seats === 1 ? 'libera' : 'liberan'} ${counted(seats, ['cupo de rematrícula', 'cupos de rematrícula'])}`,
    requests > 0 && `se ${requests === 1 ? 'anula' : 'anulan'} ${counted(requests, ['solicitud de curso intensivo', 'solicitudes de cursos intensivos'])}`,
  ].filter(Boolean)
  if (parts.length === 0) return null
  const sentence = parts.join(' y ')
  return `${sentence[0].toUpperCase()}${sentence.slice(1)}. Los estudiantes reciben un aviso y esto no se deshace.`
}

/** What differs between the preview that was confirmed and the one the server now answers. */
export function cutChanges(before: CutEffects, after: CutEffects): string[] {
  const names: Record<string, string> = {
    cupos_liberados: 'Cupos liberados', cupos_a_registro: 'Plazos que decide Registro', intensivo_anulados: 'Solicitudes de cursos anuladas',
  }
  const known = Object.keys(EFFECT_WORDS)
  const ids = [...known, ...Object.keys({ ...before, ...after }).filter((id) => !known.includes(id))]
  const lines = ids.filter((id) => (before[id] ?? 0) !== (after[id] ?? 0)).map((id) => {
    const words = EFFECT_WORDS[id]?.words[1] ?? id.replaceAll('_', ' ')
    return `${names[id] ?? words[0].toUpperCase() + words.slice(1)}: antes ${before[id] ?? 0}, ahora ${after[id] ?? 0}.`
  })
  return lines.length > 0 ? lines : ['Los totales son los mismos, pero cambió a quiénes se aplican.']
}

export function periodCompleteness(period: Pick<CutPeriod, 'year' | 'period' | 'is_complete'>): { title: string; detail: string } {
  return period.is_complete
    ? { title: `${paymentPeriodName(period)}: corte completo`, detail: 'Trae todas las plantillas necesarias: puede enviar solicitudes, abrir y cerrar tickets y liberar cupos.' }
    : { title: `${paymentPeriodName(period)}: corte parcial`, detail: 'Guarda los pagos y puede enviar solicitudes, pero no libera cupos ni reclama cobros que faltan. Un pago en un plan que no eligió sí abre su ticket.' }
}

// ── Refusals ─────────────────────────────────────────────────────────────────

type HttpError = { response?: { status?: number; data?: { message?: unknown; errors?: unknown; preview?: unknown; affected_waiting?: unknown; paid_waiting?: unknown } } }

/** The 409 of a change that affects waiting requests (`{ message, affected_waiting, paid_waiting? }`); null for any
 * other error. */
export function mappingConflict(error: unknown): { affected: number; paid?: number } | null {
  const response = (error as HttpError | null)?.response
  const { affected_waiting: affected, paid_waiting: paid } = response?.data ?? {}
  if (response?.status !== 409 || typeof affected !== 'number') return null
  return { affected, ...(typeof paid === 'number' ? { paid } : {}) }
}

/** Asks before a plantilla waiting students paid in stops counting for the enrollment (S50). */
export function paidPlantillaSummary(plantilla: string, paid: number, destination: 'other' | 'course') {
  return {
    title: destination === 'other' ? 'Pasar a «Otro cobro» una plantilla con pagos' : 'Usar en un curso una plantilla con pagos',
    confirmLabel: destination === 'other' ? 'Pasar a «Otro cobro»' : 'Usar en el curso',
    tone: 'destructive' as const,
    rows: [{ label: 'Plantilla', value: plantilla }, { label: 'Estudiantes en espera que ya pagaron en ella', value: String(paid) }],
    consequence: 'Su pago deja de contar para la rematrícula. Su lugar no se libera solo: cuando venza su plazo, lo decide Registro.'
      + (destination === 'course' ? ' No se puede deshacer: un curso con pagos conserva su plantilla.' : ''),
  }
}

/** Asks before the window stops counting what waiting students already paid. */
export function paymentPeriodChangeSummary(affected: number) {
  return {
    title: 'Cambiar el período de pago',
    confirmLabel: 'Cambiar el período',
    tone: 'destructive' as const,
    rows: [{ label: 'Solicitudes en espera con pagos', value: String(affected) }],
    consequence: 'Esos pagos dejan de contar para la rematrícula: la ventana solo mira las cuotas del período nuevo.',
  }
}

export interface CutRefusal { message: string; files: { file: string; errors: string[] }[] }

/** The 422 body of refused files (`{ message, errors }` with file and row); null for any other error. */
export function cutRefusal(error: unknown): CutRefusal | null {
  const response = (error as HttpError)?.response
  if (response?.status !== 422 || typeof response.data?.message !== 'string') return null
  const errors = (Array.isArray(response.data.errors) ? response.data.errors : []) as { file?: string; row?: number | null; message?: string }[]
  const files = new Map<string, string[]>()
  for (const { file = '', row, message = '' } of errors) {
    files.set(file, [...(files.get(file) ?? []), row == null ? message : `Fila ${row}: ${message}`])
  }
  return { message: response.data.message, files: [...files].map(([file, list]) => ({ file, errors: list })) }
}

/** The 409 of a confirm whose preview is no longer what would happen. */
export function cutConflict(error: unknown): { message: string; preview: CutPreview } | null {
  const response = (error as HttpError)?.response
  if (response?.status !== 409 || !response.data?.preview || typeof response.data.message !== 'string') return null
  return { message: response.data.message, preview: response.data.preview as CutPreview }
}
