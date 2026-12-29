import { expect, test, type Page } from '@playwright/test'

import { authenticateAdmin } from './support/admin'
import { reviewShots } from './support/shots'

// enrollment-order S2-S4: the joint import with its preview, the plantilla mapping and the prices of a period.

test.describe.configure({ timeout: 60_000 })

const PERIOD = { year: 2027, period: 1 }
const concept = (code: string, label: string, amount: number, cuotas: number, applies_to = 'plan') => ({
  code, label, amount, cuotas, total: amount * cuotas, active: true, applies_to,
})
const concepts = () => [
  concept('sin_beca', 'Sin beca', 1650, 5), concept('beca_desafio', 'Beca Desafío', 1320, 5), concept('reprobada_1', '1 materia reprobada', 240, 5),
  concept('carnet_universitario', 'Carnet universitario', 250, 1, 'todos'), concept('rotacion', 'Rotación', 400, 1, 'asignados'),
]
const plantillas = () => [
  { plantilla: 'MED Beca DESAFIO', rows: 410, concept: null as string | null, suggestion: 'beca_desafio' as string | null, intensive: false },
  { plantilla: 'MED SIN BECA', rows: 1220, concept: 'sin_beca' as string | null, suggestion: 'sin_beca' as string | null, intensive: false },
  { plantilla: 'CURSO DE VERANO BIO', rows: 6, concept: null, suggestion: null, intensive: true },
]
const preview = (digest: string, unmapped: string[], over: Record<string, unknown> = {}) => ({
  digest, files: [{ name: 'sin-beca.xlsx', rows: 1220 }, { name: 'desafio.xlsx', rows: 410 }], rows: 1630, new: 1500, updated: 130, newly_paid: 87,
  alerts: [], alerts_count: 0, unknown_documents: ['99999999'], unknown_documents_count: 1,
  periods: [{ ...PERIOD, is_complete: unmapped.length === 0, unmapped_plantillas: unmapped, unmapped_suggestions: Object.fromEntries(unmapped.map((name) => [name, name === 'MEDICINAROT' ? 'rotacion' : null])), missing_plantillas: [{ plantilla: 'MEDICINA REPROBADA1', concept: 'reprobada_1' }] }],
  older_than_last_cut: false,
  effects: { rematriculas_enviadas: 40, cupos_liberados: 3, intensivo_anulados: 2, intensivo_inscritos: 1, intensivo_sin_inscripcion: 1, plan_distinto_abiertos: 4, cobro_faltante_resueltos: 2 },
  ...over,
})

interface Calls { method: string; path: string; search: URLSearchParams; body: string | null }
interface Options {
  conflict?: boolean
  refused?: boolean
  /** Waiting requests that depend on the concept of «MED SIN BECA» (S42). */
  waiting?: number
  /** Waiting students who paid in «MED SIN BECA» (S50). */
  paid?: number
  /** The period also has «Otro cobro» and an insurance plantilla (S41). */
  other?: boolean
}

async function mockPayments(page: Page, options: Options = {}) {
  const calls: Calls[] = []
  const items = plantillas()
  const prices = concepts()
  if (options.other) {
    prices.push(concept('otro', 'Otro cobro', 0, 1, 'asignados'))
    items.push({ plantilla: 'SEGURO MEDICO', rows: 30, concept: null, suggestion: 'otro', intensive: false })
  }
  let mapped = false
  let conflict = options.conflict ?? false
  await authenticateAdmin(page)
  await page.route((url) => url.pathname.startsWith('/api/admin/payments') || url.pathname.startsWith('/api/admin/reenrollment'), async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    calls.push({ method, path: url.pathname, search: url.searchParams, body: request.postData() })
    const json = (data: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
    const path = url.pathname.replace('/api/admin/payments', '')
    if (url.pathname === '/api/admin/reenrollment/windows') return json([{ id: 1, term_code: 'I/2027', starts_on: '2027-01-05', ends_on: '2027-01-30', is_open: true, payment_config: PERIOD }])
    if (path === '/concepts') return json({ ...PERIOD, items: prices })
    const one = /^\/concepts\/(\w+)$/.exec(path)
    if (one && method === 'PATCH') {
      const found = prices.find((item) => item.code === one[1])!
      Object.assign(found, request.postDataJSON())
      return json(found)
    }
    if (path === '/plantillas' && method === 'GET') return json({ ...PERIOD, items })
    if (path === '/plantillas' && method === 'PUT') {
      const body = request.postDataJSON() as { plantilla: string; concept: string | null; confirm?: boolean }
      const current = items.find((item) => item.plantilla === body.plantilla)?.concept ?? null
      if (options.paid && body.concept === 'otro' && !body.confirm) {
        return json({ message: `${options.paid} estudiantes en espera ya pagaron en esta plantilla`, affected_waiting: options.paid, paid_waiting: options.paid }, 409)
      }
      if (options.waiting && current !== null && current !== body.concept && !body.confirm) {
        const message = `Cambiar esta plantilla afecta a ${options.waiting} solicitud(es) en espera: confirma para guardar. Lo que quede distinto se revisa con el siguiente corte`
        return json({ message, affected_waiting: options.waiting }, 409)
      }
      if (body.plantilla === 'CURSO DE VERANO BIO') return json({ detail: 'La plantilla es de un curso intensivo: no necesita concepto' }, 409)
      mapped = true
      const found = items.find((item) => item.plantilla === body.plantilla)
      if (found) found.concept = body.concept
      return json({ plantilla: body.plantilla, rows: 0, concept: body.concept, suggestion: null, intensive: false })
    }
    if (path === '/cuts/preview') {
      if (options.refused) {
        return json({ message: 'Hay filas con errores', errors: [{ file: 'sin-beca.xlsx', row: 4, message: 'Monto inválido' }, { file: 'desafio.xlsx', row: 9, message: 'Fecha inválida' }] }, 422)
      }
      return json(preview(mapped ? 'digest-2' : 'digest-1', mapped ? [] : ['MEDICINAROT']))
    }
    if (path === '/cuts/confirm') {
      if (conflict) {
        conflict = false
        return json({ message: 'Los datos cambiaron desde la vista previa: revísala de nuevo antes de confirmar', preview: preview('digest-new', [], { newly_paid: 90, effects: { rematriculas_enviadas: 40, cupos_liberados: 1, intensivo_anulados: 2 } }) }, 409)
      }
      return json({ ...preview('x', []), digest: undefined, batch_id: 5, imported_at: '2027-01-12T10:00:00', already_applied: false })
    }
    return json({ detail: `Unmocked E2E request: ${method} ${url.pathname}` }, 404)
  })
  return calls
}

const report = (name: string) => ({ name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(name) })
const chooseFiles = (page: Page) => page.getByLabel('Reportes del portal de pagos (.xlsx)').setInputFiles([report('sin-beca.xlsx'), report('desafio.xlsx')])
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

test('the import previews what will happen, with the releases standing out, and only then confirms', async ({ page }) => {
  const calls = await mockPayments(page)
  await page.goto('/payments')
  const date = page.getByLabel('Fecha en que exportaste los archivos')
  await expect(date).toHaveValue(today())
  await expect(page.getByText('Con una fecha equivocada se puede liberar el cupo de quien sí pagó.')).toBeVisible()
  const look = page.getByRole('button', { name: 'Ver qué pasará' })
  await expect(look).toBeDisabled()
  await expect(look).toHaveAccessibleDescription('Agrega al menos un archivo del reporte.')

  await chooseFiles(page)
  await expect(page.getByRole('list', { name: 'Archivos elegidos' }).getByRole('listitem')).toHaveCount(2)
  await date.fill('2099-01-01')
  await expect(look).toHaveAccessibleDescription('La fecha no puede ser futura.')
  await date.fill(today())
  await reviewShots(page, 'payments-import', { fullPage: true })
  await look.click()

  await expect(page.getByRole('alert').filter({ hasText: 'Antes de confirmar' })).toContainText('Se liberan 3 cupos de rematrícula y se anulan 2 solicitudes de cursos intensivos.')
  const effects = page.getByRole('region', { name: 'Efectos del corte' })
  await expect(effects).toContainText('3 cupos liberados: se anulan las solicitudes de rematrícula sin pago')
  await expect(effects).toContainText('40 rematrículas enviadas a Registro')
  await expect(effects).toContainText('1 ticket «Pago sin inscripción» que se abre')
  await expect(effects).toContainText('2 tickets «Falta un cobro» que se cierran solos')
  await expect(page.getByRole('region', { name: 'Año 2027 · Período 1: corte parcial' })).toContainText('MEDICINA REPROBADA1')
  const files = page.getByRole('region', { name: 'Archivos y filas' })
  await expect(files).toContainText('Recién pagadas')
  await expect(files).toContainText('99999999')
  await expect(files.getByRole('row', { name: /desafio\.xlsx/ })).toContainText('410')
  expect(calls.some((call) => call.path.endsWith('/cuts/confirm'))).toBe(false)
  expect(calls.find((call) => call.path.endsWith('/cuts/preview'))!.body).toContain(`name="report_date"\r\n\r\n${today()}`)
  await reviewShots(page, 'payments-preview', { fullPage: true })

  // Mapping an unmapped plantilla from the preview asks for it again.
  await page.getByRole('combobox', { name: 'Concepto de MEDICINAROT' }).click()
  await expect(page.getByRole('option', { name: 'Sin concepto' })).toBeVisible()
  // the last option, by keyboard: on a phone the list scrolls
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('option', { name: 'Rotación' })).toHaveAttribute('data-highlighted', '')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Año 2027 · Período 1: corte completo' })).toBeVisible()

  await page.getByRole('button', { name: 'Confirmar importación' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Cupos liberados')
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Confirmar importación' }).click()
  await expect(page.getByText('Importación confirmada')).toBeVisible()
  const confirmed = calls.find((call) => call.path.endsWith('/cuts/confirm'))!.body!
  expect(confirmed).toContain('digest-2')
  expect(confirmed).toContain('filename="sin-beca.xlsx"')
  expect(confirmed).toContain('filename="desafio.xlsx"')
})

test('when the data changed since the preview, the new one is shown and nothing is applied', async ({ page }) => {
  await mockPayments(page, { conflict: true })
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  await page.getByRole('button', { name: 'Confirmar importación' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar importación' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Los datos cambiaron desde la vista previa' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Archivos y filas' })).toContainText('90')
  await expect(page.getByRole('list', { name: 'Qué cambió' })).toContainText('Cupos liberados: antes 3, ahora 1.')
  await reviewShots(page, 'payments-changed', { fullPage: true })
  await expect(page.getByText('Importación confirmada')).toHaveCount(0)
})

test('refused files list their errors by file and row', async ({ page }) => {
  await mockPayments(page, { refused: true })
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'Hay filas con errores' })
  await expect(alert).toContainText('No se guardó nada.')
  await expect(alert).toContainText('sin-beca.xlsx')
  await expect(alert).toContainText('Fila 4: Monto inválido')
  await expect(alert).toContainText('Fila 9: Fecha inválida')
  await reviewShots(page, 'payments-errors')
})

test('a suggestion is shown and never saved until it is chosen; a course plantilla is refused beside its name', async ({ page }) => {
  const calls = await mockPayments(page)
  await page.goto('/payments?tab=plantillas')
  const table = page.getByRole('table')
  await expect(table.getByRole('row', { name: /MED Beca DESAFIO/ })).toContainText('Sugerencia por el nombre, sin guardar')
  await expect(table.getByRole('row', { name: /CURSO DE VERANO BIO/ })).toContainText('Curso intensivo')
  await expect(page.getByText('1 de 2 plantillas sin concepto')).toBeVisible()
  expect(calls.some((call) => call.method === 'PUT')).toBe(false)
  await reviewShots(page, 'payments-plantillas', { fullPage: true })

  await page.getByRole('button', { name: 'Usar «Beca Desafío»' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toBe(JSON.stringify({ ...PERIOD, plantilla: 'MED Beca DESAFIO', concept: 'beca_desafio' }))
  await expect(page.getByText('Todas las plantillas tienen concepto')).toBeVisible()

  await page.getByLabel('Nombre exacto de la plantilla').fill('CURSO DE VERANO BIO')
  await page.getByRole('combobox', { name: 'Concepto de la plantilla nueva' }).click()
  await page.getByRole('option', { name: 'Sin beca' }).click()
  await page.getByRole('button', { name: 'Agregar plantilla' }).click()
  await expect(page.getByLabel('Nombre exacto de la plantilla')).toHaveAccessibleDescription('La plantilla es de un curso intensivo: no necesita concepto')
})

test('prices and charges are edited per period and only what changed is sent', async ({ page }) => {
  const calls = await mockPayments(page)
  await page.goto('/payments?tab=precios')
  await expect(page.getByRole('row', { name: /^Sin beca/ })).toContainText('8.250 Bs')
  await expect(page.getByRole('row', { name: /Rotación/ })).toContainText('Solo a quien Finanzas suscriba')
  await reviewShots(page, 'payments-prices', { fullPage: true })

  await page.getByRole('button', { name: 'Editar Rotación' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Monto por cuota (Bs)').fill('0')
  await expect(dialog.getByRole('alert')).toContainText('El monto debe ser mayor que cero')
  await dialog.getByLabel('Monto por cuota (Bs)').fill('450')
  await dialog.getByRole('combobox', { name: 'A quién se cobra' }).click()
  await page.getByRole('option', { name: 'A todos los estudiantes' }).click()
  await dialog.getByRole('button', { name: 'Guardar' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PATCH')?.body).toBe(JSON.stringify({ amount: 450, applies_to: 'todos' }))
  const patch = calls.find((call) => call.method === 'PATCH')!
  expect([patch.path.endsWith('/concepts/rotacion'), patch.search.get('year'), patch.search.get('period')]).toEqual([true, '2027', '1'])
})

test('the payments screen fits its width without horizontal page scroll', async ({ page }) => {
  await mockPayments(page)
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  await expect(page.getByRole('region', { name: 'Efectos del corte' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
})

test('the preview suggests a concept by name and saves it only when the person accepts it', async ({ page }) => {
  const calls = await mockPayments(page)
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  await expect(page.getByText('Sugerencia por el nombre, sin guardar')).toBeVisible()
  expect(calls.some((call) => call.method === 'PUT')).toBe(false)
  await reviewShots(page, 'payments-preview-suggestion', { fullPage: true })
  await page.getByRole('button', { name: 'Usar «Rotación»' }).click()
  await expect.poll(() => calls.find((call) => call.method === 'PUT')?.body).toContain('"concept":"rotacion"')
  await expect(page.getByRole('region', { name: 'Año 2027 · Período 1: corte completo' })).toBeVisible()
})

test('S27 with no plantilla mapped the preview warns that nothing will be sent, and old files are flagged', async ({ page }) => {
  await mockPayments(page)
  await page.route('**/api/admin/payments/plantillas**', (route) => route.fulfill({ json: { ...PERIOD, items: plantillas().map((item) => ({ ...item, concept: null })) } }))
  await page.route('**/api/admin/payments/cuts/preview', (route) => route.fulfill({ json: preview('d', ['MEDICINAROT'], { older_than_last_cut: true }) }))
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  const warning = page.getByRole('alert').filter({ hasText: 'No se enviará ninguna rematrícula' })
  await expect(warning).toContainText('Año 2027 · Período 1')
  await expect(warning.getByRole('link', { name: 'Ir a «Plantillas»' })).toHaveAttribute('href', '/payments?tab=plantillas&year=2027&period=1')
  await expect(page.getByRole('alert').filter({ hasText: 'más antiguos que el último corte' })).toBeVisible()
  await reviewShots(page, 'payments-nothing-mapped', { fullPage: true })
})

test('S27 with a plantilla mapped there is no such warning', async ({ page }) => {
  await mockPayments(page)
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  await expect(page.getByRole('region', { name: 'Efectos del corte' })).toBeVisible()
  await expect(page.getByText('No se enviará ninguna rematrícula')).toHaveCount(0)
  await expect(page.getByText('más antiguos que el último corte')).toHaveCount(0)
})

test('S4 files that pass 20 MB together are refused before uploading', async ({ page }) => {
  const calls = await mockPayments(page)
  await page.goto('/payments')
  await page.getByLabel('Reportes del portal de pagos (.xlsx)').setInputFiles(
    ['a', 'b', 'c'].map((name) => ({ ...report(`${name}.xlsx`), buffer: Buffer.alloc(8 * 1024 * 1024) })),
  )
  await expect(page.getByRole('alert').filter({ hasText: '«c.xlsx» no entra: todos los archivos juntos no pueden pasar de 20 MB' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Archivos elegidos' }).getByRole('listitem')).toHaveCount(2)
  await expect(page.getByText('20 MB entre todos')).toBeVisible()
  expect(calls.some((call) => call.path.includes('/cuts/'))).toBe(false)
  await reviewShots(page, 'payments-too-big')
})

test('S33 the preview and the result say how many wait for the mapping and link to «Plantillas»', async ({ page }) => {
  await mockPayments(page)
  const waitingFor = (count: number) => ({ periods: [{ ...PERIOD, is_complete: false, unmapped_plantillas: ['MED SEGURO'], unmapped_suggestions: {}, missing_plantillas: [], waiting_mapping: count }] })
  await page.route('**/api/admin/payments/cuts/preview', (route) => route.fulfill({ json: preview('d1', [], { ...waitingFor(3), effects: {} }) }))
  await page.route('**/api/admin/payments/cuts/confirm', (route) => route.fulfill({
    json: { ...preview('x', [], { ...waitingFor(1), effects: {} }), batch_id: 6, imported_at: '2027-01-12T10:00:00', already_applied: false },
  }))
  await page.goto('/payments')
  await chooseFiles(page)
  await page.getByRole('button', { name: 'Ver qué pasará' }).click()
  const waits = page.getByRole('status').filter({ hasText: 'concepto de una plantilla' })
  await expect(waits).toContainText('3 solicitudes pagaron y esperan que asignes el concepto de una plantilla.')
  await expect(waits.getByRole('link', { name: 'Ir a «Plantillas»' })).toHaveAttribute('href', '/payments?tab=plantillas&year=2027&period=1')
  await reviewShots(page, 'import-mapping-wait', { show: waits })
  await page.getByRole('button', { name: 'Confirmar importación' }).click()
  await expect(page.getByText('Importación confirmada')).toBeVisible()
  await expect(waits).toContainText('1 solicitud pagó y espera que asignes el concepto de una plantilla.')
})

const puts = (calls: Calls[]) => calls.filter((call) => call.method === 'PUT').map((call) => JSON.parse(call.body!) as Record<string, unknown>)

test('S42 changing or removing a concept waiting requests use asks first; cancelling keeps the old one', async ({ page }) => {
  const calls = await mockPayments(page, { waiting: 3 })
  await page.goto('/payments?tab=plantillas')
  const select = page.getByRole('combobox', { name: 'Concepto de MED SIN BECA' })
  const pick = async (option: string) => {
    await select.click()
    await page.getByRole('option', { name: option }).click()
  }
  const dialog = page.getByRole('alertdialog')

  await pick('Beca Fundador')
  await expect(dialog).toContainText('Cambiar el concepto de una plantilla en uso')
  await expect(dialog.getByText('Solicitudes en espera afectadas')).toBeVisible()
  await expect(dialog).toContainText('3')
  await expect(dialog).toContainText('Las que queden distintas pasan a revisión, con el plazo detenido, hasta el siguiente corte de pagos.')
  await expect(dialog).toContainText('no abre tickets ni envía avisos')
  await reviewShots(page, 'payments-mapping-confirm')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(select).toContainText('Sin beca')
  await expect(page.getByRole('table').getByRole('alert')).toHaveCount(0)
  expect(puts(calls)).toEqual([{ ...PERIOD, plantilla: 'MED SIN BECA', concept: 'beca_fundador' }])

  await pick('Beca Fundador')
  await dialog.getByRole('button', { name: 'Cambiar el concepto' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(select).toContainText('Beca Fundador')
  expect(puts(calls).at(-1)).toEqual({ ...PERIOD, plantilla: 'MED SIN BECA', concept: 'beca_fundador', confirm: true })

  await pick('Sin concepto')
  await expect(dialog).toContainText('Quitar el concepto de una plantilla en uso')
  await dialog.getByRole('button', { name: 'Quitar el concepto' }).click()
  await expect(select).toContainText('Sin concepto')
  expect(puts(calls).at(-1)).toEqual({ ...PERIOD, plantilla: 'MED SIN BECA', concept: null, confirm: true })
})

test('S42 the form that adds a plantilla asks the same, and clears only once it is saved', async ({ page }) => {
  const calls = await mockPayments(page, { waiting: 1 })
  await page.goto('/payments?tab=plantillas')
  const name = page.getByLabel('Nombre exacto de la plantilla')
  await name.fill('MED SIN BECA')
  await page.getByRole('combobox', { name: 'Concepto de la plantilla nueva' }).click()
  await page.getByRole('option', { name: 'Diferenciado 20%' }).click()
  await page.getByRole('button', { name: 'Agregar plantilla' }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(name).toHaveValue('MED SIN BECA')
  await expect(name).not.toHaveAttribute('aria-invalid', 'true')

  await page.getByRole('button', { name: 'Agregar plantilla' }).click()
  await dialog.getByRole('button', { name: 'Cambiar el concepto' }).click()
  await expect(name).toHaveValue('')
  expect(puts(calls).at(-1)).toEqual({ ...PERIOD, plantilla: 'MED SIN BECA', concept: 'dif_20', confirm: true })
})

test('S50 moving a plantilla students paid in to «Otro cobro» says how many and asks first', async ({ page }) => {
  const calls = await mockPayments(page, { paid: 2 })
  await page.goto('/payments?tab=plantillas')
  await page.getByRole('combobox', { name: 'Concepto de MED SIN BECA' }).click()
  await page.getByRole('option', { name: 'Otro cobro' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Pasar a «Otro cobro» una plantilla con pagos')
  await expect(dialog.getByText('Estudiantes en espera que ya pagaron en ella')).toBeVisible()
  await expect(dialog).toContainText('2')
  await expect(dialog).toContainText('Su lugar no se libera solo')
  await reviewShots(page, 'payments-paid-plantilla-confirm')
  await dialog.getByRole('button', { name: 'Pasar a «Otro cobro»' }).click()
  await expect(dialog).toHaveCount(0)
  expect(puts(calls).at(-1)).toEqual({ ...PERIOD, plantilla: 'MED SIN BECA', concept: 'otro', confirm: true })
})

test('S41 «Otro cobro» is suggested and assigned like any concept, and has no price', async ({ page }) => {
  const calls = await mockPayments(page, { other: true })
  await page.goto('/payments?tab=plantillas')
  const row = page.getByRole('table').getByRole('row', { name: /SEGURO MEDICO/ })
  await row.getByRole('button', { name: 'Usar «Otro cobro»' }).click()
  await expect(row.getByRole('combobox')).toContainText('Otro cobro')
  expect(puts(calls)).toEqual([{ ...PERIOD, plantilla: 'SEGURO MEDICO', concept: 'otro' }])
  await reviewShots(page, 'payments-other-concept', { fullPage: true })

  await page.getByRole('tab', { name: 'Precios' }).click()
  await expect(page.getByRole('row', { name: /^Sin beca/ })).toBeVisible()
  await expect(page.getByText('Otro cobro')).toHaveCount(0)
  await reviewShots(page, 'payments-prices-without-other', { fullPage: true })
})
