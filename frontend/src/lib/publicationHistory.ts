import { WEEKDAY_NAMES } from './schedulePlannerBulk.ts'
import type { ScheduleWeekday } from '../api/types.ts'

/** «Viernes 08:00–09:30»: the weekday in Spanish and the times without seconds. */
export function publishedBlockWhen(block: { weekday: ScheduleWeekday | string; start_time: string; end_time: string }): string {
  const name = WEEKDAY_NAMES[block.weekday as ScheduleWeekday] ?? block.weekday
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${block.start_time.slice(0, 5)}–${block.end_time.slice(0, 5)}`
}

/** «1 bloque» / «61 bloques». */
export function blockCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'bloque' : 'bloques'}`
}
