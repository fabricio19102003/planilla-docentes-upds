import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ACADEMIC_PERIOD_PARAM,
  MONTH_PARAM,
  YEAR_PARAM,
  academicPeriodOptions,
  withUpcomingPeriod,
  formatStoredMonthPeriod,
  guessAcademicPeriod,
  isMonthPeriod,
  parseMonthPeriod,
  parseStoredMonthPeriod,
  readStored,
  resolveAcademicPeriod,
  resolveMonthPeriod,
  withAcademicPeriod,
  withMonthPeriod,
  writeStored,
} from '../src/lib/periodContext.ts'

const TODAY = { month: 12, year: 2026 }
const BILLING = { month: 11, year: 2026 }

test('the URL carries the month as ?mes=11&anio=2026', () => {
  assert.equal(MONTH_PARAM, 'mes')
  assert.equal(YEAR_PARAM, 'anio')
  assert.deepEqual(parseMonthPeriod('11', '2026'), { month: 11, year: 2026 })
  const params = withMonthPeriod(new URLSearchParams('tab=practicas'), { month: 3, year: 2027 })
  assert.equal(params.get('mes'), '3')
  assert.equal(params.get('anio'), '2027')
  assert.equal(params.get('tab'), 'practicas', 'the other parameters of the screen are kept')
})

test('a month that is not a real period is ignored instead of crashing the screen', () => {
  for (const [month, year] of [['0', '2026'], ['13', '2026'], ['x', '2026'], ['11', ''], ['11', '26'], [null, null], ['1.5', '2026']]) {
    assert.equal(parseMonthPeriod(month, year), null, `${month}/${year}`)
  }
  assert.equal(isMonthPeriod(12, 2026), true)
  assert.equal(isMonthPeriod(12, 2), false, 'a year typed halfway is not stored')
})

test('the month starts from the billing period, not from the calendar month', () => {
  assert.deepEqual(resolveMonthPeriod({ url: null, stored: null, billing: BILLING, today: TODAY }), BILLING)
})

test('the chosen month wins: the URL first, then what the session remembers, then the billing period', () => {
  const url = { month: 9, year: 2026 }
  const stored = { month: 10, year: 2026 }
  assert.deepEqual(resolveMonthPeriod({ url, stored, billing: BILLING, today: TODAY }), url)
  assert.deepEqual(resolveMonthPeriod({ url: null, stored, billing: BILLING, today: TODAY }), stored)
})

test('without billing data the screen keeps starting from the calendar month', () => {
  assert.deepEqual(resolveMonthPeriod({ url: null, stored: null, billing: null, today: TODAY }), TODAY)
})

test('the session stores the month as AAAA-MM and survives a broken value', () => {
  assert.equal(formatStoredMonthPeriod({ month: 3, year: 2027 }), '2027-03')
  assert.deepEqual(parseStoredMonthPeriod('2027-03'), { month: 3, year: 2027 })
  for (const raw of [null, '', 'basura', '2027-13', '27-03', '2027-3']) assert.equal(parseStoredMonthPeriod(raw), null, String(raw))
})

test('storage that throws (private mode) does not break reading or writing', () => {
  const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } }
  assert.equal(readStored(broken, 'k'), null)
  assert.doesNotThrow(() => writeStored(broken, 'k', 'v'))
  const memory = new Map()
  const storage = { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) }
  writeStored(storage, 'k', 'v')
  assert.equal(readStored(storage, 'k'), 'v')
})

test('the academic period starts from the active one and is remembered like the month', () => {
  assert.equal(ACADEMIC_PERIOD_PARAM, 'period')
  assert.equal(resolveAcademicPeriod({ url: null, stored: null, active: 'II/2026', today: TODAY }), 'II/2026')
  assert.equal(resolveAcademicPeriod({ url: null, stored: 'I/2027', active: 'II/2026', today: TODAY }), 'I/2027')
  assert.equal(resolveAcademicPeriod({ url: 'I/2026', stored: 'I/2027', active: 'II/2026', today: TODAY }), 'I/2026')
  assert.equal(withAcademicPeriod(new URLSearchParams('tab=conflicts&source=draft'), 'I/2027').toString(), 'tab=conflicts&source=draft&period=I%2F2027')
})

test('a period in a format the system does not use is ignored', () => {
  assert.equal(resolveAcademicPeriod({ url: '2/2026', stored: 'II-2026', active: 'II/2026', today: TODAY }), 'II/2026')
})

test('when the active period is unknown the period is guessed from the calendar', () => {
  assert.equal(guessAcademicPeriod({ month: 3, year: 2027 }), 'I/2027')
  assert.equal(guessAcademicPeriod({ month: 12, year: 2026 }), 'II/2026')
  assert.equal(resolveAcademicPeriod({ url: null, stored: null, active: null, today: TODAY }), 'II/2026')
})

test('the period list always offers the period in use, once, without losing the order', () => {
  assert.deepEqual(academicPeriodOptions(['I/2027', 'II/2026'], 'II/2026'), ['I/2027', 'II/2026'])
  assert.deepEqual(academicPeriodOptions(['I/2027', 'II/2026'], 'I/2025'), ['I/2027', 'II/2026', 'I/2025'])
  assert.deepEqual(academicPeriodOptions([], 'II/2026'), ['II/2026'])
  assert.deepEqual(academicPeriodOptions(undefined, ''), [])
})

test('screens that prepare a period ahead also offer the one that follows the newest', () => {
  assert.deepEqual(withUpcomingPeriod(['II/2026', 'I/2026']), ['I/2027', 'II/2026', 'I/2026'])
  assert.deepEqual(withUpcomingPeriod(['I/2027', 'II/2026']), ['II/2027', 'I/2027', 'II/2026'])
  assert.deepEqual(withUpcomingPeriod(['II/2026', 'II/2027']), ['I/2028', 'II/2026', 'II/2027'], 'the order of the list is kept')
  assert.deepEqual(withUpcomingPeriod([]), [])
})
