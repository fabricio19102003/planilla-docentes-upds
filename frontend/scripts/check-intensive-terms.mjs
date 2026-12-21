import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildTermCode,
  intensiveTermFilterItems,
  parseTermCode,
  suggestPaymentPlantilla,
  termYearOptions,
  withTermAndPlantilla,
} from '../src/lib/intensiveTerms.ts'

const course = (term_code) => ({ term_code })

test('the period filters offer the periods that have courses, newest first, plus «Todos»', () => {
  const items = intensiveTermFilterItems([course('VER/2027'), course('INV/2026'), course('VER/2027'), course('VER/2026')], '')
  assert.deepEqual(items.map((item) => item.value), ['all', 'VER/2027', 'INV/2026', 'VER/2026'])
  assert.deepEqual(items.map((item) => item.label), ['Todos', 'Verano 2027', 'Invierno 2026', 'Verano 2026'])
})

test('a period in the URL or in the filter that has no course yet is still listed', () => {
  const items = intensiveTermFilterItems([course('VER/2027')], 'INV/2027')
  assert.deepEqual(items.map((item) => item.value), ['all', 'INV/2027', 'VER/2027'])
})

test('no courses at all leaves only «Todos»', () => {
  assert.deepEqual(intensiveTermFilterItems(undefined, '').map((item) => item.value), ['all'])
})

test('the form builds the code from season and year, and reads it back', () => {
  assert.equal(buildTermCode('verano', 2027), 'VER/2027')
  assert.equal(buildTermCode('invierno', 2026), 'INV/2026')
  assert.equal(buildTermCode('', 2027), '')
  assert.equal(buildTermCode('verano', null), '')
  assert.deepEqual(parseTermCode('INV/2026'), { season: 'invierno', year: 2026 })
  assert.deepEqual(parseTermCode(''), { season: '', year: null })
  assert.deepEqual(parseTermCode('II/2026'), { season: '', year: null })
})

test('the year selector goes from last year to two years ahead', () => {
  assert.deepEqual(termYearOptions(2026, null), [2025, 2026, 2027, 2028])
  assert.deepEqual(termYearOptions(2026, 2031), [2025, 2026, 2027, 2028, 2031], 'an existing course keeps its year')
})

test('the payment template is suggested from the period', () => {
  assert.equal(suggestPaymentPlantilla('VER/2027'), 'CURSO DE VERANO 2027')
  assert.equal(suggestPaymentPlantilla('INV/2026'), 'CURSO DE INVIERNO 2026')
  assert.equal(suggestPaymentPlantilla(''), '')
})

test('changing the period updates the template only while the staff did not edit it', () => {
  const form = { term_code: '', payment_plantilla: '' }
  const first = withTermAndPlantilla(form, 'VER/2027')
  assert.deepEqual(first, { term_code: 'VER/2027', payment_plantilla: 'CURSO DE VERANO 2027' })
  const second = withTermAndPlantilla(first, 'INV/2027')
  assert.equal(second.payment_plantilla, 'CURSO DE INVIERNO 2027')
  const edited = withTermAndPlantilla({ ...second, payment_plantilla: 'MI PLANTILLA' }, 'VER/2028')
  assert.equal(edited.payment_plantilla, 'MI PLANTILLA')
  assert.equal(edited.term_code, 'VER/2028')
})
