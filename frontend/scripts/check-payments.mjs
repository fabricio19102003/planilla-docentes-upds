// enrollment-order S2-S4 (staff): concepts per period, plantilla mapping and the joint import.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import {
  addReportFiles, conceptForm, conceptGroups, conceptLabel, conceptPatch, conceptProblem, cutConflict, cutForm, cutRefusal,
  defaultPaymentPeriod, destructiveWarning, effectLines, effectTiles, importBlockReason, mappingSummary, paymentPeriodFromParams,
  periodCompleteness, reportDateProblem, cutChanges, nothingMapped, mappingConflict, paidPlantillaSummary, paymentPeriodChangeSummary, CONCEPT_ITEMS,
} from '../src/lib/payments.ts'

const concept = (over = {}) => ({ code: 'sin_beca', label: 'Sin beca', amount: 1650, cuotas: 5, total: 8250, active: true, applies_to: 'plan', ...over })
const file = (name, size = 1000) => ({ name, size })

test('S2 the default period is the open window one, then any configured one, then today', () => {
  const windows = [{ is_open: false, payment_config: { year: 2026, period: 2 } }, { is_open: true, payment_config: { year: 2027, period: 1 } }]
  assert.deepEqual(defaultPaymentPeriod(windows, '2026-12-24'), { year: 2027, period: 1 })
  assert.deepEqual(defaultPaymentPeriod(windows.slice(0, 1), '2026-12-24'), { year: 2026, period: 2 })
  assert.deepEqual(defaultPaymentPeriod([], '2026-12-24'), { year: 2026, period: 2 })
  assert.deepEqual(defaultPaymentPeriod(undefined, '2027-03-01'), { year: 2027, period: 1 })
})

test('S2 the period in the address is read only when both halves are valid', () => {
  assert.deepEqual(paymentPeriodFromParams(new URLSearchParams('year=2027&period=1')), { year: 2027, period: 1 })
  for (const query of ['year=2027', 'year=27&period=1', 'year=2027&period=0', 'year=abc&period=1']) {
    assert.equal(paymentPeriodFromParams(new URLSearchParams(query)), null, query)
  }
})

test('S2 concepts are grouped: semester plans, reprobadas and additional charges', () => {
  const items = ['sin_beca', 'reprobada_1', 'carnet_universitario', 'dif_20', 'rotacion'].map((code) => concept({ code }))
  assert.deepEqual(conceptGroups(items).map((group) => [group.title, group.items.map((item) => item.code)]), [
    ['Planes del semestre', ['sin_beca', 'dif_20']],
    ['Materias reprobadas', ['reprobada_1']],
    ['Cargos adicionales', ['carnet_universitario', 'rotacion']],
  ])
})

test('S2 a price is above zero with up to two decimals and the cuotas go from 1 to 12', () => {
  const form = conceptForm(concept())
  assert.equal(conceptProblem(form), null)
  assert.equal(conceptProblem({ ...form, amount: '1650,50' }), null)
  for (const amount of ['', '0', '-3', '10.555', 'abc']) assert.match(conceptProblem({ ...form, amount }), /monto/i, amount)
  for (const cuotas of ['', '0', '13', '1.5']) assert.equal(conceptProblem({ ...form, cuotas }), 'Las cuotas van de 1 a 12', cuotas)
})

test('S2 only what changed is sent, and a plan never changes who it applies to', () => {
  const plan = concept()
  assert.equal(conceptPatch(plan, conceptForm(plan)), null)
  assert.deepEqual(conceptPatch(plan, { ...conceptForm(plan), amount: '1700', applies_to: 'todos' }), { amount: 1700 })
  const charge = concept({ code: 'rotacion', applies_to: 'asignados', amount: 400, cuotas: 1 })
  assert.deepEqual(conceptPatch(charge, { ...conceptForm(charge), applies_to: 'todos', active: false }), { applies_to: 'todos', active: false })
})

test('S3 the mapping summary counts what still has no concept, intensive plantillas apart', () => {
  const items = [
    { plantilla: 'A', rows: 3, concept: 'sin_beca', suggestion: 'sin_beca', intensive: false },
    { plantilla: 'B', rows: 1, concept: null, suggestion: 'dif_20', intensive: false },
    { plantilla: 'V', rows: 9, concept: null, suggestion: null, intensive: true },
  ]
  assert.equal(mappingSummary(items), '1 de 2 plantillas sin concepto')
  assert.equal(mappingSummary(items.slice(0, 1)), 'Todas las plantillas tienen concepto')
  assert.equal(mappingSummary([]), 'Todavía no hay plantillas en este período')
  assert.equal(conceptLabel('beca_desafio'), 'Beca Desafío')
  assert.equal(conceptLabel(null), 'Sin concepto')
  assert.equal(conceptLabel('nuevo'), 'nuevo')
})

test('S4 only xlsx files of up to 10 MB are added, never twice, and at most 20', () => {
  const first = addReportFiles([], [file('a.xlsx'), file('b.XLSX'), file('c.pdf'), file('d.xlsx', 10 * 1024 * 1024 + 1)])
  assert.deepEqual(first.files.map((f) => f.name), ['a.xlsx', 'b.XLSX'])
  assert.deepEqual(first.problems, ['«c.pdf» no es un archivo .xlsx', '«d.xlsx» supera el límite de 10 MB'])
  assert.equal(addReportFiles(first.files, [file('a.xlsx')]).files.length, 2)
  const full = addReportFiles([], Array.from({ length: 22 }, (_, i) => file(`${i}.xlsx`)))
  assert.equal(full.files.length, 20)
  assert.deepEqual(full.problems, ['Sube como máximo 20 archivos a la vez'])
})

test('S4 the export date is required and never in the future', () => {
  assert.equal(reportDateProblem('', '2026-12-24'), 'Indica la fecha en que exportaste los archivos.')
  assert.equal(reportDateProblem('2026-12-25', '2026-12-24'), 'La fecha no puede ser futura.')
  assert.equal(reportDateProblem('2026-12-24', '2026-12-24'), null)
  assert.equal(importBlockReason([], '2026-12-24', '2026-12-24'), 'Agrega al menos un archivo del reporte.')
  assert.equal(importBlockReason([file('a.xlsx')], '', '2026-12-24'), 'Indica la fecha en que exportaste los archivos.')
  assert.equal(importBlockReason([file('a.xlsx')], '2026-12-20', '2026-12-24'), null)
})

test('S4 the multipart body carries every file, the date and, to confirm, the digest', () => {
  const files = [new File(['1'], 'a.xlsx'), new File(['2'], 'b.xlsx')]
  const preview = cutForm(files, '2026-12-20')
  assert.deepEqual(preview.getAll('files').map((f) => f.name), ['a.xlsx', 'b.xlsx'])
  assert.equal(preview.get('report_date'), '2026-12-20')
  assert.equal(preview.has('digest'), false)
  assert.equal(cutForm(files, '2026-12-20', 'abc').get('digest'), 'abc')
})

const effects = {
  rematriculas_enviadas: 2, cupos_liberados: 1, intensivo_anulados: 3, intensivo_inscritos: 1, plan_distinto_abiertos: 2,
  cobro_faltante_abiertos: 1, plan_distinto_resueltos: 1, pago_fuera_de_plazo_abiertos: 0, intensivo_sin_inscripcion: 1,
  algo_nuevo: 4,
}

test('S4 the effects read in words, the destructive ones first, and nothing unknown is hidden', () => {
  const lines = effectLines(effects)
  assert.deepEqual(lines.slice(0, 2).map(({ id, tone }) => [id, tone]), [['cupos_liberados', 'destructive'], ['intensivo_anulados', 'destructive']])
  assert.equal(lines[0].text, '1 cupo liberado: se anula la solicitud de rematrícula sin pago')
  assert.equal(lines[1].text, '3 solicitudes de cursos intensivos anuladas por falta de pago')
  assert.ok(lines.some((line) => line.text === '1 ticket «Pago sin inscripción» que se abre'))
  assert.ok(lines.some((line) => line.text === 'algo nuevo: 4'))
  assert.ok(!lines.some((line) => line.id === 'pago_fuera_de_plazo_abiertos'))
  assert.deepEqual(effectLines({}), [])
})

test('S4 the tiles total requests sent, seats released, tickets and enrollments', () => {
  assert.deepEqual(effectTiles(effects).map(({ id, value }) => [id, value]), [
    ['enviadas', 2], ['liberados', 1], ['registro', 0], ['abiertos', 4], ['cerrados', 1], ['inscritos', 1], ['anulados', 3],
  ])
})

test('S4 releasing seats or annulling requests is warned before confirming', () => {
  assert.equal(destructiveWarning({ rematriculas_enviadas: 2 }), null)
  assert.equal(destructiveWarning({ cupos_liberados: 2 }), 'Se liberan 2 cupos de rematrícula. Los estudiantes reciben un aviso y esto no se deshace.')
  assert.equal(destructiveWarning({ cupos_liberados: 1, intensivo_anulados: 2 }),
    'Se libera 1 cupo de rematrícula y se anulan 2 solicitudes de cursos intensivos. Los estudiantes reciben un aviso y esto no se deshace.')
})

test('S4 a period says whether the cut is complete and what that means', () => {
  const complete = periodCompleteness({ year: 2027, period: 1, is_complete: true })
  assert.equal(complete.title, 'Año 2027 · Período 1: corte completo')
  const partial = periodCompleteness({ year: 2027, period: 1, is_complete: false })
  assert.equal(partial.title, 'Año 2027 · Período 1: corte parcial')
  assert.match(partial.detail, /no libera cupos/)
  assert.match(partial.detail, /plan que no eligió sí abre su ticket/)
})

test('S4 a refused file lists its errors by file and row', () => {
  const refusal = cutRefusal({ response: { status: 422, data: { message: 'Hay filas con errores', errors: [
    { file: 'a.xlsx', row: 4, message: 'Monto inválido' }, { file: 'b.xlsx', row: null, message: 'Falta la columna Estado' },
    { file: 'a.xlsx', row: 9, message: 'Fecha inválida' },
  ] } } })
  assert.equal(refusal.message, 'Hay filas con errores')
  assert.deepEqual(refusal.files, [
    { file: 'a.xlsx', errors: ['Fila 4: Monto inválido', 'Fila 9: Fecha inválida'] },
    { file: 'b.xlsx', errors: ['Falta la columna Estado'] },
  ])
  assert.equal(cutRefusal({ response: { status: 422, data: { detail: 'La fecha del reporte no puede ser futura' } } }), null)
  assert.equal(cutRefusal(new Error('x')), null)
})

test('S4 a changed state brings the new preview instead of applying', () => {
  const preview = { digest: 'new' }
  assert.deepEqual(cutConflict({ response: { status: 409, data: { message: 'Los datos cambiaron', preview } } }), { message: 'Los datos cambiaron', preview })
  assert.equal(cutConflict({ response: { status: 409, data: { detail: 'otra cosa' } } }), null)
  assert.equal(cutConflict({ response: { status: 422, data: {} } }), null)
})

test('an expired admin session on /payments returns to it after login', () => {
  const client = readFileSync(new URL('../src/api/client.ts', import.meta.url), 'utf8')
  const roots = client.match(/const adminRoots = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? ''
  assert.match(roots, /'payments'/)
})

test('S3 the preview suggests a concept for an unmapped plantilla, only as something to accept', async () => {
  const { suggestedConcept } = await import('../src/lib/payments.ts')
  const period = { unmapped_suggestions: { 'MED SIN BECA': 'sin_beca', OTRA: null } }
  assert.equal(suggestedConcept(period, 'MED SIN BECA'), 'sin_beca')
  assert.equal(suggestedConcept(period, 'OTRA'), null)
  assert.equal(suggestedConcept({}, 'MED SIN BECA'), null)
  const view = readFileSync(new URL('../src/components/payments/CutSummaryView.tsx', import.meta.url), 'utf8')
  assert.match(view, /<ConceptSuggestion\b/)
  assert.match(readFileSync(new URL('../src/components/payments/PlantillasPanel.tsx', import.meta.url), 'utf8'), /<ConceptSuggestion\b/)
})

test('S25 the preview says the tickets for money of annulled re-enrollments and counts them', () => {
  const effects = { pago_sin_inscripcion_abiertos: 2 }
  assert.deepEqual(effectLines(effects).map(({ tone, text }) => [tone, text]), [['warning', '2 tickets «Pago sin inscripción» que se abren']])
  assert.equal(effectTiles(effects).find((tile) => tile.id === 'abiertos').value, 2)
})

test('S4 all the files together never pass 20 MB, said before uploading', () => {
  const big = (name) => file(name, 8 * 1024 * 1024)
  const { files, problems } = addReportFiles([], [big('a.xlsx'), big('b.xlsx'), big('c.xlsx'), file('d.xlsx', 1024)])
  assert.deepEqual(files.map((item) => item.name), ['a.xlsx', 'b.xlsx', 'd.xlsx'])
  assert.deepEqual(problems, ['«c.xlsx» no entra: todos los archivos juntos no pueden pasar de 20 MB'])
  assert.equal(addReportFiles([], [file('x.xlsx', 10 * 1024 * 1024), file('y.xlsx', 10 * 1024 * 1024)]).files.length, 2)
  assert.deepEqual(addReportFiles(files, [big('e.xlsx')]).files.length, 3)
})

test('S31 a refused confirm says what changed between both previews', () => {
  assert.deepEqual(cutChanges({ cupos_liberados: 1, intensivo_anulados: 0, rematriculas_enviadas: 2 }, { cupos_liberados: 0, intensivo_anulados: 3, rematriculas_enviadas: 2 }), [
    'Cupos liberados: antes 1, ahora 0.',
    'Solicitudes de cursos anuladas: antes 0, ahora 3.',
  ])
  assert.deepEqual(cutChanges({ rematriculas_enviadas: 2 }, { rematriculas_enviadas: 4 }), ['Rematrículas enviadas a Registro: antes 2, ahora 4.'])
  assert.deepEqual(cutChanges({ cupos_liberados: 1 }, { cupos_liberados: 1 }), ['Los totales son los mismos, pero cambió a quiénes se aplican.'])
})

test('S27 with no plantilla mapped in a period nothing will be sent', () => {
  assert.equal(nothingMapped([{ concept: null, intensive: false }, { concept: null, intensive: true }]), true)
  assert.equal(nothingMapped([]), true)
  assert.equal(nothingMapped([{ concept: null, intensive: false }, { concept: 'sin_beca', intensive: false }]), false)
})

test('S42 only a 409 with `affected_waiting` asks to confirm a mapping; any other refusal stays as it was', () => {
  const data = { message: 'Cambiar esta plantilla afecta a 3 solicitud(es) en espera: confirma para guardar.', affected_waiting: 3 }
  assert.deepEqual(mappingConflict({ response: { status: 409, data } }), { affected: 3 })
  assert.equal(mappingConflict({ response: { status: 409, data: { detail: 'La plantilla es de un curso intensivo: no necesita concepto' } } }), null)
  assert.equal(mappingConflict({ response: { status: 422, data } }), null)
  assert.equal(mappingConflict(new Error('Network Error')), null)
  assert.equal(mappingConflict(null), null)
})

test('S50 a plantilla waiting students paid in says how many before it is saved', () => {
  const data = { message: '2 estudiantes en espera ya pagaron en esta plantilla', affected_waiting: 3, paid_waiting: 2 }
  assert.deepEqual(mappingConflict({ response: { status: 409, data } }), { affected: 3, paid: 2 })
  const summary = paidPlantillaSummary('MED CARNET 2', 2, 'other')
  assert.equal(summary.confirmLabel, 'Pasar a «Otro cobro»')
  assert.deepEqual(summary.rows, [{ label: 'Plantilla', value: 'MED CARNET 2' }, { label: 'Estudiantes en espera que ya pagaron en ella', value: '2' }])
  assert.match(summary.consequence, /no se libera solo/)
  assert.equal(paidPlantillaSummary('VERANO', 1, 'course').confirmLabel, 'Usar en el curso')
})

test('S41 «Otro cobro» is a concept a plantilla can have, and it never gets a price', () => {
  assert.equal(conceptLabel('otro'), 'Otro cobro')
  assert.deepEqual(CONCEPT_ITEMS.find((item) => item.value === 'otro'), { value: 'otro', label: 'Otro cobro' })
  const other = concept({ code: 'otro', label: 'Otro cobro', amount: 0, cuotas: 1, total: 0, applies_to: 'asignados' })
  assert.deepEqual(conceptGroups([concept(), other]).flatMap((group) => group.items.map((item) => item.code)), ['sin_beca'])
})

test('S48 the seats that go to Registro are counted apart from the released ones and are not destructive', () => {
  assert.deepEqual(effectLines({ cupos_a_registro: 1 }).map(({ tone, text }) => [tone, text]),
    [['warning', '1 cupo con plazo vencido: no se libera, lo decide Registro']])
  assert.equal(effectLines({ cupos_a_registro: 3 })[0].text, '3 cupos con plazo vencido: no se liberan, los decide Registro')
  assert.equal(effectTiles({ cupos_a_registro: 3 }).find((tile) => tile.id === 'registro').value, 3)
  assert.equal(destructiveWarning({ cupos_a_registro: 3 }), null)
  assert.deepEqual(cutChanges({ cupos_a_registro: 1 }, { cupos_a_registro: 2 }), ['Plazos que decide Registro: antes 1, ahora 2.'])
})

test('giving a course a plantilla with payments says it cannot be undone', () => {
  assert.match(paidPlantillaSummary('VERANO', 1, 'course').consequence, /No se puede deshacer: un curso con pagos conserva su plantilla\./)
  assert.doesNotMatch(paidPlantillaSummary('MED CARNET 2', 1, 'other').consequence, /deshacer/)
})

test('changing the payment period says how many waiting requests paid before it is saved', () => {
  const summary = paymentPeriodChangeSummary(2)
  assert.deepEqual(summary.rows, [{ label: 'Solicitudes en espera con pagos', value: '2' }])
  assert.match(summary.consequence, /dejan de contar/)
  assert.equal(summary.confirmLabel, 'Cambiar el período')
})

test('C18 the preview of a cut names the lapsed-document tickets it opens', () => {
  const effects = { documento_vencido_abiertos: 2 }
  assert.deepEqual(effectLines(effects).map((line) => line.text), ['2 tickets «Documento vencido con pago» que se abren'])
  assert.equal(effectTiles(effects).find((tile) => tile.id === 'abiertos').value, 2)
})
