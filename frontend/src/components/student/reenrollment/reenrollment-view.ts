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
