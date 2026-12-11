// Types and pure helpers of the staff leaderboard: who completed or observed the most re-enrollment requests.

export type LeaderboardPeriod = 'week' | 'month' | 'window'

export interface LeaderboardRow {
  /** Standard competition ranking: people with the same total share the rank (1, 1, 3). */
  rank: number
  /** Null when the user was deleted; the name kept on the history is shown instead. */
  user_id: number | null
  full_name: string
  completed: number
  observed: number
  total: number
}

export interface StaffLeaderboard {
  period: LeaderboardPeriod
  window_id: number | null
  rows: LeaderboardRow[]
}

export const LEADERBOARD_PERIODS: { value: LeaderboardPeriod; label: string; hint: string }[] = [
  { value: 'week', label: 'Semana', hint: 'Últimos 7 días' },
  { value: 'month', label: 'Mes', hint: 'Últimos 30 días' },
  { value: 'window', label: 'Ventana', hint: 'Toda la ventana seleccionada' },
]

export const EMPTY_LEADERBOARD_TEXT = 'Todavía nadie realizó ni observó solicitudes en este período'

/** Query string of the endpoint; only the Ventana tab needs the window. */
export function leaderboardParams(period: LeaderboardPeriod, windowId: number): { period: LeaderboardPeriod; window_id?: number } {
  return period === 'window' ? { period, window_id: windowId } : { period }
}

/**
 * The top three in display order [left, centre, right], so the first place stands in the centre;
 * a missing place is null. Everyone else goes to the list.
 */
export function podiumSplit(rows: LeaderboardRow[]): { podium: (LeaderboardRow | null)[]; rest: LeaderboardRow[] } {
  const [first, second, third] = rows
  return { podium: [second ?? null, first ?? null, third ?? null], rest: rows.slice(3) }
}

export function rankLabel(rank: number): string {
  return `${rank}.º`
}

/** «3 realizadas · 1 observada». */
export function tallyLabel(row: Pick<LeaderboardRow, 'completed' | 'observed'>): string {
  const done = `${row.completed} ${row.completed === 1 ? 'realizada' : 'realizadas'}`
  const observed = `${row.observed} ${row.observed === 1 ? 'observada' : 'observadas'}`
  return `${done} · ${observed}`
}

/** The signed-in admin's own row; a deleted user (no id) never matches. */
export function isCurrentUser(row: Pick<LeaderboardRow, 'user_id'>, currentUserId: number | null | undefined): boolean {
  return row.user_id !== null && currentUserId !== null && currentUserId !== undefined && row.user_id === currentUserId
}

/** Stable key so a person keeps their element while the order changes. */
export function rowKey(row: Pick<LeaderboardRow, 'user_id' | 'full_name'>): string {
  return row.user_id !== null ? `user-${row.user_id}` : `name-${row.full_name}`
}
