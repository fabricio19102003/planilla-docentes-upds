// beui-components S4: pure helpers and structural contract of the staff leaderboard card.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  EMPTY_LEADERBOARD_TEXT,
  LEADERBOARD_PERIODS,
  isCurrentUser,
  leaderboardParams,
  podiumSplit,
  rankLabel,
  rowKey,
  tallyLabel,
} from '../src/lib/staffLeaderboard.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const row = (rank, name, completed, observed, userId = rank * 10) => ({
  rank, user_id: userId, full_name: name, completed, observed, total: completed + observed,
})

test('the tabs are Semana, Mes and Ventana in that order', () => {
  assert.deepEqual(LEADERBOARD_PERIODS.map((p) => [p.value, p.label]), [['week', 'Semana'], ['month', 'Mes'], ['window', 'Ventana']])
})

test('the query asks for the window only on the Ventana tab', () => {
  assert.deepEqual(leaderboardParams('week', 7), { period: 'week' })
  assert.deepEqual(leaderboardParams('month', 7), { period: 'month' })
  assert.deepEqual(leaderboardParams('window', 7), { period: 'window', window_id: 7 })
})

test('the podium puts the first place in the centre and leaves the rest for the list', () => {
  const rows = [row(1, 'Ana', 3, 1), row(2, 'Beto', 2, 0), row(3, 'Carla', 1, 0), row(4, 'Dario', 1, 0)]
  const { podium, rest } = podiumSplit(rows)
  assert.deepEqual(podium.map((r) => r?.full_name), ['Beto', 'Ana', 'Carla'])
  assert.deepEqual(rest.map((r) => r.full_name), ['Dario'])
})

test('the podium has gaps when fewer than three people are ranked', () => {
  assert.deepEqual(podiumSplit([]), { podium: [null, null, null], rest: [] })
  const one = podiumSplit([row(1, 'Ana', 1, 0)])
  assert.deepEqual(one.podium.map((r) => r?.full_name ?? null), [null, 'Ana', null])
  const two = podiumSplit([row(1, 'Ana', 2, 0), row(2, 'Beto', 1, 0)])
  assert.deepEqual(two.podium.map((r) => r?.full_name ?? null), ['Beto', 'Ana', null])
})

test('tied people share the medal of their rank', () => {
  const { podium, rest } = podiumSplit([row(1, 'Ana', 2, 0), row(1, 'Beto', 1, 1), row(3, 'Carla', 1, 0), row(3, 'Dario', 1, 0)])
  assert.deepEqual(podium.map((r) => r?.rank), [1, 1, 3])
  assert.deepEqual(rest.map((r) => [r.rank, r.full_name]), [[3, 'Dario']])
})

test('rank labels are ordinal', () => {
  assert.equal(rankLabel(1), '1.º')
  assert.equal(rankLabel(12), '12.º')
})

test('the tally reads «realizadas · observadas» with the right plural', () => {
  assert.equal(tallyLabel(row(1, 'Ana', 3, 1)), '3 realizadas · 1 observada')
  assert.equal(tallyLabel(row(1, 'Ana', 1, 0)), '1 realizada · 0 observadas')
})

test('only the signed-in admin matches, and a deleted user never does', () => {
  assert.equal(isCurrentUser(row(1, 'Ana', 1, 0, 5), 5), true)
  assert.equal(isCurrentUser(row(1, 'Ana', 1, 0, 5), 6), false)
  assert.equal(isCurrentUser(row(1, 'Ana', 1, 0, 5), undefined), false)
  assert.equal(isCurrentUser(row(1, 'Ex', 1, 0, null), 0), false)
})

test('a row key is the user id, or the name of a deleted user', () => {
  assert.equal(rowKey(row(1, 'Ana', 1, 0, 5)), 'user-5')
  assert.equal(rowKey(row(1, 'Ex Personal', 1, 0, null)), 'name-Ex Personal')
})

test('the empty text is the one the staff asked for', () => {
  assert.equal(EMPTY_LEADERBOARD_TEXT, 'Todavía nadie realizó ni observó solicitudes en este período')
})

test('the card has the title, tabs, states, highlight and reduced motion', () => {
  const card = read('src/components/reenrollment/StaffLeaderboard.tsx')
  assert.ok(card.includes('Personal con más solicitudes atendidas'))
  assert.match(card, /<Tabs\b/)
  assert.match(card, /LEADERBOARD_PERIODS\.map/)
  assert.match(card, /useReenrollmentLeaderboard\(/)
  assert.match(card, /useAuth\(\)/)
  assert.match(card, /isCurrentUser\(/)
  assert.ok(card.includes('Tú'))
  assert.match(card, /<Skeleton\b/)
  assert.match(card, /EMPTY_LEADERBOARD_TEXT/)
  assert.match(card, /apiErrorMessage\(/)
  assert.match(card, /role="alert"/)
  assert.match(card, /useReducedMotion\(\)/)
  assert.match(card, /<motion\.li\b[^>]*\blayout\b/)
  assert.match(card, /Crown|Medal/)
  assert.doesNotMatch(card, /#[0-9a-fA-F]{6}\b/)
})

test('the metrics panel renders the card next to the load by assignee with the panel window', () => {
  const panel = read('src/components/reenrollment/MetricsPanel.tsx')
  assert.match(panel, /<StaffLeaderboard windowId=\{windowId\} \/>/)
  assert.ok(panel.indexOf('Carga abierta por responsable') < panel.indexOf('<StaffLeaderboard'))
})

test('the hook reads the admin leaderboard endpoint and waits for the window on the Ventana tab', () => {
  const hook = read('src/api/hooks/useReenrollmentLeaderboard.ts')
  assert.ok(hook.includes('/admin/reenrollment/leaderboard'))
  assert.match(hook, /leaderboardParams\(/)
  assert.match(hook, /enabled:/)
})
