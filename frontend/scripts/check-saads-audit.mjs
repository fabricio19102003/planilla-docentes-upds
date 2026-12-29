import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AUDIT_RESULTS,
  activeAuditFilters,
  auditQueryParams,
  completeSummary,
  importErrorList,
  isSelectable,
  issueLabel,
  planLetterLabel,
  resultBadge,
  selectableIds,
  totalsInOrder,
} from '../src/lib/saadsAudit.ts'

test('results are ordered with the matching one first and carry a label and tone', () => {
  assert.deepEqual(AUDIT_RESULTS.map((r) => r.value), ['coincide', 'faltan', 'grupo_distinto', 'de_mas', 'realizada_sin_registro', 'sin_letra', 'sin_grupo'])
  assert.deepEqual(resultBadge('coincide'), { label: 'Coincide', variant: 'success' })
  assert.equal(resultBadge('faltan').label, 'Faltan materias')
  assert.equal(resultBadge('grupo_distinto').variant, 'warning')
  assert.equal(resultBadge('realizada_sin_registro').variant, 'error')
  assert.equal(resultBadge('sin_letra').label, 'Sin letra configurada')
})

test('totals come out in display order with zeros kept', () => {
  const rows = totalsInOrder({ coincide: 3, faltan: 1, grupo_distinto: 0, de_mas: 2, realizada_sin_registro: 0, sin_letra: 4 })
  assert.deepEqual(rows.map((r) => [r.value, r.count]), [
    ['coincide', 3], ['faltan', 1], ['grupo_distinto', 0], ['de_mas', 2], ['realizada_sin_registro', 0], ['sin_letra', 4], ['sin_grupo', 0],
  ])
})

test('only «coincide» tickets that are pendiente or observada can be selected', () => {
  assert.equal(isSelectable({ result: 'coincide', status: 'pendiente' }), true)
  assert.equal(isSelectable({ result: 'coincide', status: 'observada' }), true)
  assert.equal(isSelectable({ result: 'coincide', status: 'realizada' }), false)
  assert.equal(isSelectable({ result: 'faltan', status: 'pendiente' }), false)
  assert.deepEqual(selectableIds([
    { request_id: 1, result: 'coincide', status: 'pendiente' },
    { request_id: 2, result: 'coincide', status: 'realizada' },
    { request_id: 3, result: 'de_mas', status: 'pendiente' },
    { request_id: 4, result: 'coincide', status: 'observada' },
  ]), [1, 4])
})

test('a ticket without a letter says so', () => {
  assert.equal(planLetterLabel('D'), 'D')
  assert.equal(planLetterLabel(null), 'Sin letra')
})

test('audit query params drop empty filters', () => {
  assert.deepEqual(auditQueryParams({ result: '', semester: '3', groupId: '', assignee: 'me', page: 2 }), { semester: '3', assignee: 'me', page: 2 })
  assert.deepEqual(auditQueryParams({ result: 'faltan', semester: '', groupId: '7', assignee: '', page: 1 }), { result: 'faltan', group_id: '7', page: 1 })
})

test('bulk completion summary and import errors', () => {
  assert.equal(completeSummary({ completed: [1, 2], refused: [] }), '2 ticket(s) marcados como realizados.')
  assert.equal(completeSummary({ completed: [1], refused: [{ request_id: 5, reason: 'x' }] }), '1 ticket(s) marcados como realizados · 1 rechazado(s).')
  assert.deepEqual(importErrorList({ response: { status: 422, data: { errors: ['Fila 2: mal', { row: 3, message: 'peor' }] } } }), ['Fila 2: mal', 'Fila 3: peor'])
  assert.deepEqual(importErrorList(new Error('x')), [])
})

test('issue kinds sent by the API have human labels', () => {
  assert.equal(issueLabel('missing'), 'Falta registrar')
  assert.equal(issueLabel('wrong_letter'), 'Letra distinta')
  assert.equal(issueLabel('extra'), 'De más')
  assert.equal(issueLabel('no_letter'), 'Sin letra configurada')
  assert.equal(issueLabel('no_subject'), 'Materia sin asignar')
  assert.equal(issueLabel('otra'), 'otra')
})

test('QA fixes: export keeps the filters, groups name their semester, refusals name the student', async () => {
  const lib = await import('../src/lib/saadsAudit.ts')
  assert.deepEqual(lib.exportQueryParams({ result: 'faltan', semester: '2', groupId: '7', assignee: 'me', page: 3 }),
    { result: 'faltan', semester: '2', group_id: '7', assignee: 'me' })
  assert.equal(lib.groupOptionLabel({ semester: 3, group_code: 'M-01', shift: 'M' }), 'Sem. 3 · M-01 · M')
  assert.equal(lib.refusedLabel({ request_id: 29, reason: 'x' }, new Map([[29, 'Ana Pérez']])), 'Ana Pérez')
  assert.equal(lib.refusedLabel({ request_id: 30, reason: 'x' }, new Map()), 'Solicitud #30')
  assert.ok(lib.AUDIT_RESULTS.some((r) => r.value === 'sin_grupo'))
  assert.equal(lib.issueLabel('unscheduled'), 'Sin grupo asignado')
})

test('the folded filters say how many are set', () => {
  assert.equal(activeAuditFilters({ result: '', semester: '', groupId: '', assignee: '', page: 3 }), 0)
  assert.equal(activeAuditFilters({ result: 'faltan', semester: '2', groupId: '', assignee: 'me', page: 1 }), 3)
})

test('the preview says what was read and what it replaces', async () => {
  const { previewFacts, replaceNotice } = await import('../src/lib/saadsAudit.ts')
  const preview = { period: 'II/2026', offerings: 636, subjects: 63, students: 2443, registrations: 18907, unknown_documents: ['1', '2'], current: null }
  assert.deepEqual(previewFacts(preview), [
    ['Período', 'II/2026'], ['Materias abiertas', '636'], ['Materias distintas', '63'], ['Estudiantes', '2443'],
    ['Registros', '18907'], ['Documentos que no son de ningún estudiante', '2'],
  ])
  assert.equal(replaceNotice(preview), null)
  assert.equal(replaceNotice({ ...preview, current: { file_name: null, imported_at: '2027-01-10T14:00:00', offerings: 10, students: 3 } }),
    'Reemplaza al reporte actual: sin nombre · 10 materia(s) abiertas · 3 estudiante(s).')
})
