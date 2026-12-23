import assert from 'node:assert/strict'
import test from 'node:test'

import { importCountRows, importHeadline, missingColumnsFrom, visibleCountRows } from '../src/lib/academicRecordsState.ts'
import { activeFilterCount, boardColumns } from '../src/lib/reenrollmentBoard.ts'
import { scrollEdges } from '../src/lib/scrollEdges.ts'
import { apiErrorStatus } from '../src/lib/userCredentials.ts'

// ux-wave3-polish S4 (EST M-9, M-14, B-1, B-4): the pure rules behind the polished screens.

const counts = (over = {}) => ({
  rows: 10, valid_rows: 7, error_rows: 3, students_new: 0, students_updated: 0, students_unchanged: 0, records_new: 0, records_updated: 0,
  records_unchanged: 0, terms_new: 0, subjects_new: 0, teachers_linked: 0, warnings: 0, ...over,
})

test('M-9 the preview lists only the counters that are not zero, in the same order as before', () => {
  assert.deepEqual(visibleCountRows(counts({ students_new: 2, records_new: 5 })), [
    { label: 'Filas leídas', value: 10 },
    { label: 'Filas con error (se omiten)', value: 3 },
    { label: 'Estudiantes nuevos', value: 2 },
    { label: 'Materias cursadas nuevas', value: 5 },
  ])
  assert.deepEqual(visibleCountRows(counts({ rows: 0, valid_rows: 0, error_rows: 0 })), [])
})

test('M-9 previous behaviour: importCountRows still returns every counter, zeros included', () => {
  assert.equal(importCountRows(counts()).length, 11)
  assert.deepEqual(importCountRows(counts())[2], { label: 'Estudiantes nuevos', value: 0 })
})

test('M-9 one headline says what to do about the rows with errors', () => {
  assert.equal(importHeadline(counts({ valid_rows: 0, error_rows: 3 })), '3 filas con error: corrige el archivo y vuelve a cargarlo')
  assert.equal(importHeadline(counts({ valid_rows: 0, error_rows: 1 })), '1 fila con error: corrige el archivo y vuelve a cargarlo')
  assert.equal(importHeadline(counts({ valid_rows: 7, error_rows: 3 })), '3 filas con error no se importan; las 7 filas válidas sí')
  assert.equal(importHeadline(counts({ valid_rows: 1, error_rows: 2 })), '2 filas con error no se importan; la fila válida sí')
  assert.equal(importHeadline(counts({ valid_rows: 7, error_rows: 0 })), null)
  assert.equal(importHeadline(counts({ rows: 0, valid_rows: 0, error_rows: 0 })), 'El archivo no tiene filas para importar')
})

test('M-9 the missing columns of the server message become a list; other messages stay as they are', () => {
  assert.deepEqual(missingColumnsFrom('Faltan columnas: EstudianteNombre, EstudianteApellidos, GrupoTurno'), ['EstudianteNombre', 'EstudianteApellidos', 'GrupoTurno'])
  assert.equal(missingColumnsFrom('El archivo no es un CSV válido'), null)
  assert.equal(missingColumnsFrom('Faltan columnas: '), null)
})

test('M-14 the filter count adds the filters in force: the status only counts in the table, the default values do not', () => {
  const base = { status: 'pendiente', semester: '', search: '', foreign: 'all', page: 1, assignee: '', group: '' }
  assert.equal(activeFilterCount(base, 'board'), 0)
  assert.equal(activeFilterCount(base, 'table'), 1)
  assert.equal(activeFilterCount({ ...base, status: '' }, 'table'), 0)
  assert.equal(activeFilterCount({ ...base, semester: '3', group: '21', foreign: 'foreign', assignee: 'me', search: ' mam ' }, 'board'), 5)
  assert.equal(activeFilterCount({ ...base, search: '   ' }, 'board'), 0)
  assert.equal(activeFilterCount({ ...base, status: 'observada', semester: '2' }, 'table'), 2)
})

test('B-4 the board hides «Anulada» until asked; the order of the others is kept', () => {
  assert.deepEqual(boardColumns(false), ['pendiente', 'observada', 'realizada'])
  assert.deepEqual(boardColumns(true), ['pendiente', 'observada', 'realizada', 'anulada'])
})

test('B-4 the edges of a scroll area say where there is more to see', () => {
  assert.deepEqual(scrollEdges({ scrollLeft: 0, clientWidth: 974, scrollWidth: 974 }), { start: false, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: 0, clientWidth: 974, scrollWidth: 1352 }), { start: false, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 200, clientWidth: 974, scrollWidth: 1352 }), { start: true, end: true })
  assert.deepEqual(scrollEdges({ scrollLeft: 378, clientWidth: 974, scrollWidth: 1352 }), { start: true, end: false })
  assert.deepEqual(scrollEdges({ scrollLeft: -378, clientWidth: 974, scrollWidth: 1352 }), { start: true, end: false })
})

test('B-1 the HTTP status of a failed request is read from the response; no response gives null', () => {
  assert.equal(apiErrorStatus({ response: { status: 404, data: { detail: 'x' } } }), 404)
  assert.equal(apiErrorStatus({ response: {} }), null)
  assert.equal(apiErrorStatus(new Error('network')), null)
  assert.equal(apiErrorStatus(undefined), null)
})

// B-2 / B-6 (student portal copy, both languages).
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

test('B-2 the history average has an explanation when there is nothing to average, in both languages', () => {
  assert.equal(es['history.avg.empty'], 'Sin notas finales todavía')
  assert.equal(ptBR['history.avg.empty'], 'Ainda sem notas finais')
})

test('B-6 the notifications text does not talk about a development version, in both languages', () => {
  assert.doesNotMatch(es['push.unavailable'], /desarrollo/i)
  assert.doesNotMatch(ptBR['push.unavailable'], /desenvolvimento/i)
  assert.equal(es['push.unavailable'], 'Las notificaciones no están disponibles por ahora. Inténtalo más tarde.')
})
