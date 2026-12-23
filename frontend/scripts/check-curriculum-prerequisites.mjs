import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appliedSummary,
  canApplyPrerequisites,
  hiddenErrors,
  previewSummary,
  prerequisitesLabel,
} from '../src/components/curriculum/prerequisites-view.ts'

const preview = (patch = {}) => ({
  file_sha256: 'a'.repeat(64), rows: 3, valid_rows: 3, error_count: 0, errors: [], current: 0, ...patch,
})

test('only a reviewed file without errors can be applied', () => {
  assert.equal(canApplyPrerequisites(null), false)
  assert.equal(canApplyPrerequisites(preview()), true)
  assert.equal(canApplyPrerequisites(preview({ valid_rows: 2, error_count: 1, errors: [{ row: 3, message: 'Fila 3: falta la materia' }] })), false)
})

test('the preview summary tells what will happen', () => {
  assert.equal(previewSummary(preview()), '3 correlatividad(es) válidas de 3 fila(s).')
  assert.equal(previewSummary(preview({ current: 12 })), '3 correlatividad(es) válidas de 3 fila(s). Reemplaza las 12 que hay hoy.')
  assert.equal(
    previewSummary(preview({ valid_rows: 1, error_count: 2 })),
    '2 fila(s) con errores de 3. Corrige el archivo y vuelve a revisarlo: no se carga nada hasta que todas las filas sean válidas.',
  )
})

test('errors beyond the 200 listed are counted as hidden', () => {
  assert.equal(hiddenErrors(preview({ error_count: 250, errors: new Array(200).fill({ row: 2, message: 'x' }) })), 50)
  assert.equal(hiddenErrors(preview({ error_count: 1, errors: [{ row: 2, message: 'x' }] })), 0)
})

test('the result and the button wording include the counts', () => {
  assert.equal(appliedSummary({ file_sha256: 'x', count: 5, removed: 0 }), 'Se cargaron 5 correlatividad(es).')
  assert.equal(appliedSummary({ file_sha256: 'x', count: 5, removed: 3 }), 'Se cargaron 5 correlatividad(es) (reemplazó 3).')
  assert.equal(prerequisitesLabel(undefined), 'Correlatividades')
  assert.equal(prerequisitesLabel(0), 'Correlatividades (0)')
  assert.equal(prerequisitesLabel(41), 'Correlatividades (41)')
})
