import assert from 'node:assert/strict'
import test from 'node:test'

import {
  activeFilterCount,
  blockedReason,
  contractText,
  designationKpis,
  effectiveStatus,
  pageSummary,
  statusFromParam,
  displayName,
  filterByStatus,
  semesterChipLabel,
  statusFilterCounts,
  weeklyHoursOf,
} from '../src/lib/designationListView.ts'

const row = (overrides = {}) => ({
  id: 1, status: 'active', monthly_hours: 8, has_contract: false, ...overrides,
})

const items = [
  row({ id: 1, monthly_hours: 8, has_contract: true }),
  row({ id: 2, monthly_hours: 12.5 }),
  row({ id: 3, status: 'finalized', monthly_hours: 4, has_contract: true }),
  row({ id: 4, status: 'finalized', monthly_hours: null }),
]

test('KPIs count designations by status, contract and add the monthly hours', () => {
  assert.deepEqual(designationKpis(items), { total: 4, active: 2, finalized: 2, monthlyHours: 24.5, withContract: 2 })
})

test('KPIs of an empty list are all zero', () => {
  assert.deepEqual(designationKpis([]), { total: 0, active: 0, finalized: 0, monthlyHours: 0, withContract: 0 })
})

test('status quick filter counts match the KPIs and the "all" bucket', () => {
  assert.deepEqual(statusFilterCounts(items), { all: 4, active: 2, finalized: 2 })
  assert.deepEqual(statusFilterCounts([]), { all: 0, active: 0, finalized: 0 })
})

test('filterByStatus keeps the order and returns everything for "all"', () => {
  assert.deepEqual(filterByStatus(items, 'all').map((i) => i.id), [1, 2, 3, 4])
  assert.deepEqual(filterByStatus(items, 'active').map((i) => i.id), [1, 2])
  assert.deepEqual(filterByStatus(items, 'finalized').map((i) => i.id), [3, 4])
  assert.deepEqual(filterByStatus([], 'active'), [])
})

test('uppercase names are shown in Title Case, mixed case names stay as written', () => {
  assert.equal(displayName('ANA MARÍA PÉREZ'), 'Ana María Pérez')
  assert.equal(displayName('JUAN DE LA CRUZ'), 'Juan de la Cruz')
  assert.equal(displayName("MARÍA O'BRIEN-LÓPEZ"), "María O'Brien-López")
  assert.equal(displayName('Ana Pérez'), 'Ana Pérez')
  assert.equal(displayName('de la Rosa'), 'de la Rosa')
  assert.equal(displayName('  '), '')
})

test('semester chip shows a short label for known semesters and the original text otherwise', () => {
  assert.equal(semesterChipLabel('PRIMERO'), '1.º sem')
  assert.equal(semesterChipLabel('Séptimo'), '7.º sem')
  assert.equal(semesterChipLabel('3'), '3.º sem')
  assert.equal(semesterChipLabel('Electiva'), 'Electiva')
})

test('active filter count ignores empty filters and the default status', () => {
  assert.equal(activeFilterCount({ search: '', period: '', semester: '', type: '', status: 'all' }, ''), 0)
  assert.equal(activeFilterCount({ search: '  ', period: '', semester: '', type: '', status: 'all' }, ''), 0)
  assert.equal(activeFilterCount({ search: 'ana', period: '', semester: 'PRIMERO', type: 'practice', status: 'active' }, ''), 4)
  assert.equal(activeFilterCount({ search: '', period: 'I/2026', semester: '', type: '', status: 'all' }, 'CI-1'), 2)
})

test('contract dates read as a range, with plain words for open ends', () => {
  assert.equal(contractText({ contract_start_date: null, contract_end_date: null }), 'Todo el período')
  assert.equal(contractText({ contract_start_date: '2026-08-10', contract_end_date: '2026-12-18' }), '10/08/2026 – 18/12/2026')
  assert.equal(contractText({ contract_start_date: '2026-08-10', contract_end_date: null }), '10/08/2026 – fin del período')
  assert.equal(contractText({ contract_start_date: null, contract_end_date: '2026-12-18' }), 'Inicio del período – 18/12/2026')
})

test('weekly hours fall back to the calculated value and then to a dash', () => {
  assert.equal(weeklyHoursOf({ weekly_hours: 4, weekly_hours_calculated: 2 }), 4)
  assert.equal(weeklyHoursOf({ weekly_hours: null, weekly_hours_calculated: 2 }), 2)
  assert.equal(weeklyHoursOf({ weekly_hours: null, weekly_hours_calculated: null }), '—')
})

test('the finalize reason is only reported when the action is blocked', () => {
  const actions = (finalize) => ({ actions: { finalize } })
  assert.equal(blockedReason(actions({ allowed: true, reason: null })), null)
  assert.equal(blockedReason(actions({ allowed: false, reason: 'Ya está finalizada.' })), 'Ya está finalizada.')
})

test('the page summary uses the server counters when the list came by page', () => {
  const summary = { total: 60, active: 15, finalized: 45, monthly_hours: 480, with_contract: 30, subjects: ['A', 'B'] }
  assert.deepEqual(pageSummary({ items: [row()], summary }), {
    total: 60, active: 15, finalized: 45, monthlyHours: 480, withContract: 30, subjects: ['A', 'B'],
  })
})

test('the page summary of an answer without a page is counted from its items', () => {
  const list = { items: [row({ id: 1, subject: 'Z' }), row({ id: 2, subject: 'A', status: 'finalized', has_contract: true })] }
  assert.deepEqual(pageSummary(list), { total: 2, active: 1, finalized: 1, monthlyHours: 16, withContract: 1, subjects: ['A', 'Z'] })
  assert.deepEqual(pageSummary(undefined), { total: 0, active: 0, finalized: 0, monthlyHours: 0, withContract: 0, subjects: [] })
})

test('the list opens on the current designations and falls back to everything when the period has none', () => {
  assert.equal(effectiveStatus(null, undefined), 'active')
  assert.equal(effectiveStatus(null, { total: 10, active: 3 }), 'active')
  assert.equal(effectiveStatus(null, { total: 10, active: 0 }), 'all')
  assert.equal(effectiveStatus(null, { total: 0, active: 0 }), 'active')
  assert.equal(effectiveStatus('finalized', { total: 10, active: 0 }), 'finalized')
  assert.equal(effectiveStatus('all', { total: 10, active: 3 }), 'all')
})

test('only the three known statuses are taken from the address', () => {
  assert.equal(statusFromParam('finalized'), 'finalized')
  assert.equal(statusFromParam('active'), 'active')
  assert.equal(statusFromParam('all'), 'all')
  assert.equal(statusFromParam('bogus'), null)
  assert.equal(statusFromParam(null), null)
})
