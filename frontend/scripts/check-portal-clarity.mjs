import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const billingPage = readFileSync(resolve(root, 'src/pages/BillingPage.tsx'), 'utf8')
const historyPage = readFileSync(resolve(root, 'src/pages/BillingHistoryPage.tsx'), 'utf8')
const formulaComponent = readFileSync(resolve(root, 'src/components/portal/PaymentFormula.tsx'), 'utf8')
const portalLib = readFileSync(resolve(root, 'src/lib/docentePortal.ts'), 'utf8')
const retentionPage = readFileSync(resolve(root, 'src/pages/RetentionLetterPage.tsx'), 'utf8')

// Source text of a top-level `function Name` up to the next top-level function (or EOF).
function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.notEqual(start, -1, `function ${name} must exist`)
  const next = source.indexOf('\nfunction ', start + 1)
  return source.slice(start, next === -1 ? undefined : next)
}

// ─── S2: page title and types ────────────────────────────────────────────────

test('S2 the payroll page names the month and both types: "Planilla de mes año", Teóricas y prácticas', () => {
  assert.match(billingPage, /title=\{`Planilla de \$\{monthWord\(month\.month\)\} \$\{month\.year\}`\}/)
  assert.match(billingPage, /\['Teóricas', 'prácticas'\]|month\.regular && 'Teóricas'/)
  assert.match(billingPage, /kind === 'practice' \? 'Práctica' : 'Teórica'/)
})

test('S2 "Facturación" is no longer used as an eyebrow', () => {
  assert.doesNotMatch(billingPage, /Facturación\s*—/)
  assert.doesNotMatch(billingPage, /'Facturación'\} —/)
})

test('S2 keeps the invoice instruction headline, amount, note and retention letter link', () => {
  const band = functionSource(billingPage, 'InvoiceInstructionBand')
  assert.match(band, /instruction\.headline/)
  assert.match(band, /instruction\.note/)
  assert.match(band, /RETENTION_LETTER_PATH/)
  assert.match(portalLib, /invoiceInstruction\(/)
  assert.match(formulaComponent, /formatBs\(formula\.net\)/)
})

// ─── S3: cutoff in the header ────────────────────────────────────────────────

test('S3 header shows "Corte del <start> al <end>" through the shared corte label, above the formula card', () => {
  assert.match(billingPage, /corteLabel\(month\.startDate, month\.endDate\)/)
  assert.match(billingPage, /`Corte del \$\{corte\}`/)
  assert.ok(billingPage.indexOf('description={description}') < billingPage.indexOf('<MonthContent'), 'the corte is announced before the formula card')
  assert.match(billingPage, /publicada el \$\{published\}/)
})

test('S3 "Días sin clases del corte" is gated only by excluded days and has no period line', () => {
  assert.match(billingPage, /days\.length > 0 && \(\s*<Card/)
  assert.doesNotMatch(billingPage, /Período:/)
  assert.match(billingPage, /Días sin clases del corte/)
})

// ─── S4: plain-language copy ─────────────────────────────────────────────────

test('S4 billing and history pages use the new copy and drop accounting jargon', () => {
  assert.match(billingPage, /Cómo se calcula tu pago/)
  assert.match(billingPage, /total a\s+cobrar/)
  assert.match(historyPage, /Total a cobrar/)
  assert.match(historyPage, /suma de los meses publicados/)
  for (const [name, source] of [['BillingPage', billingPage], ['BillingHistoryPage', historyPage]]) {
    assert.doesNotMatch(source, /Conciliaci[oó]n/, `${name} must not say "Conciliación"`)
    assert.doesNotMatch(source, /conciliable/i, `${name} must not say "conciliables"`)
    assert.doesNotMatch(source, /neto final/i, `${name} must not say "Neto final"`)
  }
})

test('S4 the formula hides the RC-IVA line when the retention amount is 0', () => {
  assert.match(portalLib, /showRetention: retention > 0/)
  const terms = functionSource(formulaComponent, 'closingTerms')
  assert.match(terms, /if \(formula\.showRetention\)/)
  assert.ok(terms.indexOf('formula.showRetention') < terms.indexOf('RC-IVA'), 'the retention gate must wrap the RC-IVA term')
})

test('S4 history desktop detail hides the RC-IVA line when the retention amount is 0', () => {
  const row = functionSource(historyPage, 'BillingRow')
  assert.match(row, /\(billing\.retention_amount \?\? 0\) > 0 &&/)
  assert.ok(
    row.indexOf('(billing.retention_amount ?? 0) > 0') < row.indexOf('RC-IVA / retención'),
    'the retention gate must wrap the RC-IVA line',
  )
})

test('S4 desktop table columns keep Retención and Neto', () => {
  assert.match(billingPage, /'Materia', 'Semestre', 'Grupo', 'Tipo', 'Horas', 'Bruto', 'Retención'/)
  assert.match(billingPage, /'Neto'/)
  assert.match(historyPage, /'Materia', 'Semestre', 'Grupo', 'Horas', 'Bruto', 'Retención'/)
})

// ─── S1 (page part): retention letter notice ─────────────────────────────────

test('S1 retention page tells invoicing teachers they need no letter when has_retention is false', () => {
  assert.match(retentionPage, /Vos emitís factura: no necesitás carta de retención\./)
  assert.match(retentionPage, /profile\?\.has_retention === false/)
})

test('S1 retention page disables the form and generate button without retention', () => {
  assert.match(retentionPage, /const noRetention = profile\?\.has_retention === false/)
  assert.match(retentionPage, /disabled=\{isGenerating \|\| !isFormValid \|\| noRetention\}/)
  assert.match(retentionPage, /<fieldset disabled=\{noRetention\}/)
  assert.match(retentionPage, /if \(!isFormValid \|\| noRetention\) return/)
})

test('S1 retention page behaves as before when has_retention is true or undefined', () => {
  // Only an explicit false switches the notice on.
  assert.doesNotMatch(retentionPage, /!profile\?\.has_retention/)
  assert.doesNotMatch(retentionPage, /has_retention !== true/)
  assert.match(retentionPage, /Generar y Descargar PDF/)
})
