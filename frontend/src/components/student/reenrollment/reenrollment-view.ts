// Pure view helpers of the editorial Rematrícula (turno icons, seats meter, request flow). No React, so they run under node --test.

import type { GroupBlock, GroupOption } from '../../../lib/reenrollmentState.ts'
import { shiftLabel, type GroupChoices } from '../../../lib/studentPortalState.ts'

export type ShiftIcon = 'sun' | 'sunset' | 'moon'
export type SeatsTone = 'ok' | 'warn' | 'bad'

/** Same cap as studentReceipt / estimateAmounts: only the first three recursado subjects are charged. */
export const RECURSADO_CHARGED_MAX = 3

const SHIFT_ICONS: Record<string, ShiftIcon> = { M: 'sun', T: 'sunset', N: 'moon' }
const SHIFT_TURNOS: Record<string, string> = { M: 'Turno mañana', T: 'Turno tarde', N: 'Turno noche' }
const SEGMENTS_MAX = 40
// A group with this share of its seats (or less) left reads as "casi lleno".
const FEW_SEATS_SHARE = 0.2

export function shiftIconName(shift: string): ShiftIcon {
  return SHIFT_ICONS[shift] ?? 'sun'
}

export function shiftTurnoName(shift: string): string {
  return SHIFT_TURNOS[shift] ?? `Turno ${shift}`
}

interface SeatsSource {
  capacity: number | null
  free: number | null
  is_full: boolean
}

export interface GroupSeats {
  free: number
  capacity: number
  occupied: number
  /** "39 de 40 libres" */
  text: string
  tone: SeatsTone
  full: boolean
  /** Segments of the seats bar: one per seat, at most 40. */
  segments: number
}

/** The seats of a group as the meter shows them; null when the group has no capacity data. */
export function groupSeats(group: SeatsSource): GroupSeats | null {
  if (group.capacity === null || group.free === null) return null
  const { capacity, free } = group
  const full = group.is_full
  const tone: SeatsTone = full ? 'bad' : capacity > 0 && free / capacity <= FEW_SEATS_SHARE ? 'warn' : 'ok'
  return {
    free,
    capacity,
    occupied: Math.max(0, capacity - free),
    text: `${free} de ${capacity} libres`,
    tone,
    full,
    segments: Math.min(Math.max(capacity, 1), SEGMENTS_MAX),
  }
}

export type RequestStatus = 'pendiente' | 'realizada' | 'observada' | 'anulada'

export interface RequestFlow {
  steps: { label: string }[]
  /** Index of the current step; steps.length marks all of them as done. */
  current: number
  label: string
  tone: 'warn' | 'ok' | 'bad'
  hint: string
}

const FLOWS: Record<RequestStatus, RequestFlow> = {
  pendiente: {
    steps: [{ label: 'Enviada' }, { label: 'En revisión' }, { label: 'Realizada' }],
    current: 1,
    label: 'Pendiente',
    tone: 'warn',
    hint: 'Pendiente: Registro todavía no completó tu rematrícula.',
  },
  realizada: {
    steps: [{ label: 'Enviada' }, { label: 'En revisión' }, { label: 'Realizada' }],
    current: 3,
    label: 'Realizada',
    tone: 'ok',
    hint: 'Realizada: Registro completó tu rematrícula.',
  },
  observada: {
    steps: [{ label: 'Enviada' }, { label: 'Observada' }, { label: 'Realizada' }],
    current: 1,
    label: 'Observada',
    tone: 'bad',
    hint: 'Observada: Registro encontró algo que resolver antes de completar tu rematrícula.',
  },
  anulada: {
    steps: [{ label: 'Enviada' }, { label: 'Anulada' }],
    current: 1,
    label: 'Anulada',
    tone: 'warn',
    hint: 'Anulada: cancelaste tu solicitud y liberaste tus cupos. Podés enviarla de nuevo mientras la rematrícula esté abierta.',
  },
}

/** The student can cancel a pending or observed request only while the window is open. */
export function canCancelRequest(status: RequestStatus, windowOpen: boolean): boolean {
  return windowOpen && (status === 'pendiente' || status === 'observada')
}

export function requestFlow(status: RequestStatus): RequestFlow {
  return FLOWS[status]
}

interface GroupLike {
  code: string
  shift: string
}

/** "M-01 · Mañana · 1 recursado": what the sticky bar says about the request being built. */
export function chosenSummary(group: GroupLike | undefined, recursadoCount: number): string {
  const who = group ? `${group.code} · ${shiftLabel(group.shift)}` : 'Sin grupo elegido'
  const recursado = recursadoCount === 0 ? 'sin recursado' : `${recursadoCount} ${recursadoCount === 1 ? 'recursado' : 'recursados'}`
  return `${who} · ${recursado}`
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
const WEEKDAYS_ES: Record<string, string> = {
  monday: 'lunes', tuesday: 'martes', wednesday: 'miércoles', thursday: 'jueves', friday: 'viernes', saturday: 'sábado', sunday: 'domingo',
}

type ChosenBlock = GroupBlock & { group_code: string }

function blockOrder(a: ChosenBlock, b: ChosenBlock): number {
  const day = (block: ChosenBlock) => (WEEKDAYS.includes(block.weekday) ? WEEKDAYS.indexOf(block.weekday) : WEEKDAYS.length)
  const key = (block: ChosenBlock) => [day(block), block.start_time, block.subject_code, block.group_code, block.end_time] as const
  const [left, right] = [key(a), key(b)]
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] < right[index]) return -1
    if (left[index] > right[index]) return 1
  }
  return 0
}

/**
 * The first schedule clash among the blocks of the chosen main group and of the groups chosen for each recursado/pending subject,
 * as the message the server answers (same text), or null. Mirrors the server: same weekday, start < other end and other start < end;
 * blocks that only touch do not clash; order is weekday, start, subject code.
 */
export function firstChoiceClash(
  mainGroup: GroupOption | undefined,
  choices: GroupChoices,
  groupsBySemester: Record<string, GroupOption[]>,
): string | null {
  const byId = new Map(Object.values(groupsBySemester).flat().map((group) => [group.id, group]))
  const chosen: ChosenBlock[] = (mainGroup?.blocks ?? []).map((block) => ({ ...block, group_code: mainGroup!.code }))
  for (const [code, groupId] of Object.entries(choices)) {
    const group = groupId === '' ? undefined : byId.get(groupId)
    for (const block of group?.blocks ?? []) {
      if (block.subject_code === code) chosen.push({ ...block, group_code: group!.code })
    }
  }
  chosen.sort(blockOrder)
  for (let index = 0; index < chosen.length; index += 1) {
    const first = chosen[index]
    for (const second of chosen.slice(index + 1)) {
      if (second.weekday !== first.weekday) continue
      if (first.subject_code === second.subject_code && first.group_code === second.group_code) continue
      if (first.start_time < second.end_time && second.start_time < first.end_time) {
        const start = first.start_time > second.start_time ? first.start_time : second.start_time
        const end = first.end_time < second.end_time ? first.end_time : second.end_time
        return `Choque de horario: ${first.subject_name} (${first.group_code}) y ${second.subject_name} (${second.group_code}) el ${WEEKDAYS_ES[first.weekday] ?? first.weekday} de ${start} a ${end}`
      }
    }
  }
  return null
}

export type NextActionTone = 'info' | 'success' | 'warning' | 'error'

export interface NextAction {
  tone: NextActionTone
  /** The situation, in one line. */
  title: string
  /** The one thing the student does next (or "nothing: wait"). */
  body: string
  /** Extra lines under the body, e.g. the payment reasons that block the request. */
  details: string[]
}

export interface NextActionInput {
  window: { is_open: boolean } | null
  /** The closing date, already formatted for the student; omitted when unknown. */
  windowEnds?: string
  request: { status: RequestStatus; observation_label?: string | null; observation_message?: string | null } | null
  paymentStatus?: string
  paymentReasons?: string[]
}

/** Where the student stands and what to do next: no window, closed, not sent, pending, observed, completed or cancelled. The send gates (migration, payment) live in the enablement tracker. */
export function nextAction(input: NextActionInput): NextAction {
  const { window, windowEnds, request, paymentStatus, paymentReasons = [] } = input
  const open = window?.is_open ?? false
  if (!request) {
    if (!window) {
      return { tone: 'info', title: 'Todavía no hay una rematrícula programada.', body: 'Cuando Registro abra una rematrícula vas a poder elegir tu grupo acá.', details: [] }
    }
    if (!open) {
      return { tone: 'info', title: 'La rematrícula no está abierta en este momento.', body: 'No tenés que hacer nada por ahora. Cuando Registro la abra vas a poder enviar tu solicitud desde esta página.', details: [] }
    }
    const until = windowEnds ? ` Tenés tiempo hasta el ${windowEnds}.` : ''
    return { tone: 'info', title: 'Todavía no enviaste tu solicitud.', body: `Elegí tu grupo, revisá el resumen y tocá «Enviar solicitud».${until}`, details: [] }
  }
  if (request.status === 'realizada') {
    return { tone: 'success', title: 'Tu rematrícula fue realizada por Registro.', body: 'No tenés que hacer nada más. Podés descargar tu comprobante.', details: [] }
  }
  if (request.status === 'anulada') {
    return {
      tone: 'info', title: 'Anulaste tu solicitud.',
      body: open ? 'Podés enviarla de nuevo cuando quieras, mientras la rematrícula siga abierta.' : 'La rematrícula no está abierta en este momento, así que por ahora no podés enviarla.',
      details: [],
    }
  }
  if (request.status === 'observada') {
    const label = request.observation_label ?? 'Revisá la observación'
    const message = request.observation_message ? `${request.observation_message} ` : ''
    return {
      tone: 'error', title: `Registro observó tu solicitud: ${label}.`,
      body: open ? `${message}Corregí lo indicado y reenviá tu solicitud con «Guardar cambios».` : `${message}La rematrícula ya no está abierta: acercate a Registro para resolverlo.`,
      details: [],
    }
  }
  if (paymentStatus === 'no_al_dia') {
    return {
      tone: 'warning', title: 'Registro está revisando tu solicitud.',
      body: 'Para que pueda completarla tenés que regularizar tus pagos. Cuando lo hagas, Registro la completa y el resultado aparece acá.',
      details: paymentReasons,
    }
  }
  if (paymentStatus === 'al_dia') {
    return { tone: 'info', title: 'Registro está revisando tu solicitud.', body: 'Tus pagos están al día. No tenés que hacer nada más: el resultado aparece en esta página.', details: [] }
  }
  return { tone: 'info', title: 'Registro está revisando tu solicitud.', body: 'No tenés que hacer nada más por ahora: el resultado aparece en esta página.', details: [] }
}

export type SubmitKind = 'enviada' | 'guardada'

/** A first send (or a resend after cancelling) is "enviada"; changes to a live request are "guardada". */
export function submitKind(request: { status: RequestStatus } | null | undefined): SubmitKind {
  return request && request.status !== 'anulada' ? 'guardada' : 'enviada'
}

/** What the student reads once the request reached Registro; it must outlive the refetch that remounts the form. */
export function sentNotice(kind: SubmitKind): { title: string; body: string } {
  if (kind === 'guardada') {
    return {
      title: 'Cambios guardados. Registro los va a revisar y vas a ver el estado acá.',
      body: 'Registro ya tiene tu solicitud actualizada. Cuando la revise, el resultado aparece en esta página.',
    }
  }
  return {
    title: 'Solicitud enviada. Registro la va a revisar y vas a ver el estado acá.',
    body: 'Tu solicitud llegó a Registro. No tenés que hacer nada más: cuando la revise, el resultado aparece en esta página.',
  }
}

export interface ConfirmSubmitInput {
  kind: SubmitKind
  semester: number | null
  groupLabel: string
  /** One line per extra subject: "Anatomía (recursado) · T-02". */
  extras: string[]
  /** Formatted informative total. */
  total: string
}

/** The summary the confirmation dialog shows before sending: what the student is about to send. */
export function confirmSubmitSummary({ kind, semester, groupLabel, extras, total }: ConfirmSubmitInput) {
  const sending = kind === 'enviada'
  return {
    title: sending ? 'Enviar solicitud' : 'Guardar cambios',
    confirmLabel: sending ? 'Enviar solicitud' : 'Guardar cambios',
    rows: [
      { label: 'Semestre', value: semester === null ? '—' : String(semester) },
      { label: 'Grupo', value: groupLabel },
      { label: 'Materias extra', value: extras.length > 0 ? extras.join(', ') : 'Ninguna' },
      { label: 'Total informativo', value: total },
    ],
    consequence: sending
      ? 'Registro la revisa y el resultado aparece en esta página. El total es informativo: el cobro real lo define Registro.'
      : 'Registro revisa de nuevo tu solicitud con estos cambios. El total es informativo: el cobro real lo define Registro.',
  }
}

export type EnablementKey = 'migration' | 'payment' | 'request'
export type EnablementState = 'done' | 'current' | 'locked'

export interface EnablementStep {
  key: EnablementKey
  label: string
  state: EnablementState
  /** Short state label shown as a badge: "Falta subir", "En revisión", "Pendiente", "Bloqueado"... */
  status: string
  /** The situation, or why the step is locked and what to do next. */
  text: string
  /** Extra lines, e.g. the payment reasons. */
  details: string[]
}

export interface Enablement {
  steps: EnablementStep[]
  /** The migration document (foreign) and the payment are done: the request can be built and sent. */
  unlocked: boolean
}

export interface EnablementView {
  payment?: { status: string; reasons: string[] }
  gates?: { is_foreign: boolean; migration_regularizado: boolean | null }
  request: { status: RequestStatus } | null
}

export interface SubmissionLike {
  id?: number
  status: 'en_revision' | 'aprobado' | 'rechazado'
  rejection_reason?: string | null
}

function migrationStep(regularizado: boolean, submissions: SubmissionLike[]): EnablementStep {
  const base = { key: 'migration' as const, label: 'Documento migratorio', details: [] }
  if (regularizado) return { ...base, state: 'done', status: 'Aprobado', text: 'Registro aprobó tu documento migratorio.' }
  if (submissions.some((item) => item.status === 'en_revision')) {
    return { ...base, state: 'current', status: 'En revisión', text: 'Registro está revisando tu documento. Cuando lo apruebe se habilita el pago.' }
  }
  const rejected = submissions.filter((item) => item.status === 'rechazado').sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0]
  if (rejected) {
    return { ...base, state: 'current', status: 'Rechazado', text: `Registro rechazó tu documento: ${rejected.rejection_reason ?? 'sin motivo'}. Volvé a subirlo.` }
  }
  return {
    ...base, state: 'current', status: 'Falta subir',
    text: 'Subí una foto o un PDF de uno de tus documentos migratorios. Cuando Registro lo apruebe se habilita el pago.',
  }
}

function paymentStep(payment: EnablementView['payment'], locked: boolean): EnablementStep {
  const base = { key: 'payment' as const, label: 'Pago', details: [] as string[] }
  if (locked) return { ...base, state: 'locked', status: 'Bloqueado', text: 'Se habilita cuando Registro apruebe tu documento migratorio.' }
  if (payment?.status === 'al_dia') return { ...base, state: 'done', status: 'Confirmado', text: 'Tus pagos están al día.' }
  if (payment?.status === 'no_al_dia') {
    return {
      ...base, state: 'current', status: 'Pendiente',
      text: 'Pagá en el portal de pagos de la UPDS. Tu estado se actualiza cuando Registro importa el próximo reporte.',
      details: payment.reasons,
    }
  }
  return { ...base, state: 'current', status: 'Sin controlar', text: 'Registro todavía no cargó el control de pagos. Volvé a intentar más tarde.' }
}

/** The three steps to send the request, in order: migration document (foreign only), payment, request. A step waits for the previous. */
export function enablementSteps(view: EnablementView, submissions: SubmissionLike[] = []): Enablement {
  const foreign = view.gates?.is_foreign === true
  const migration = foreign ? migrationStep(view.gates?.migration_regularizado === true, submissions) : null
  const migrationDone = migration === null || migration.state === 'done'
  const payment = paymentStep(view.payment, !migrationDone)
  const unlocked = migrationDone && payment.state === 'done'
  const live = view.request !== null && view.request.status !== 'anulada'
  const base = { key: 'request' as const, label: 'Solicitud', details: [] }
  let request: EnablementStep
  if (live) request = { ...base, state: 'done', status: 'Enviada', text: 'Tu solicitud ya está en Registro.' }
  else if (unlocked) request = { ...base, state: 'current', status: 'Disponible', text: 'Elegí tu grupo, revisá el resumen y enviá tu solicitud.' }
  else {
    request = {
      ...base, state: 'locked', status: 'Bloqueada',
      text: migrationDone ? 'Se habilita cuando tus pagos estén al día.' : 'Se habilita cuando tu documento migratorio esté aprobado y tus pagos al día.',
    }
  }
  return { steps: [...(migration ? [migration] : []), payment, request], unlocked }
}

/** The group selection and the form stay locked while the student could send a request but a previous step is missing. */
export function gatesLockRequest(
  enablement: Pick<Enablement, 'unlocked'>,
  { window, request }: { window: { is_open: boolean } | null | undefined; request: { status: RequestStatus } | null },
): boolean {
  const canSend = (window?.is_open ?? false) && (!request || request.status === 'anulada')
  return canSend && !enablement.unlocked
}
