// reenrollment-student-gates S1-S2: structural checks of the ticket card and sheet design.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
// The card and column frame is shared by the three ticket boards.
const board = read('src/components/reenrollment/RequestBoard.tsx') + read('src/components/shared/TicketBoard.tsx')
const sheet = read('src/components/reenrollment/RequestSheet.tsx')
const parts = read('src/components/reenrollment/TicketParts.tsx')

// TSX with JSX cannot be imported by node: evaluate the pure helper from its source.
const helper = parts.match(/export function initialsOf[\s\S]*?\n}\n/)[0]
const initialsOf = new Function(`${helper.replace('export ', '').replace(/\(name: [^)]*\): string/, '(name)')}; return initialsOf`)()

test('assignee initials use the first and last word', () => {
  assert.equal(initialsOf('Ana María Pérez'), 'AP')
  assert.equal(initialsOf('  luis '), 'L')
  assert.equal(initialsOf(null), '?')
})

test('the card shows the request key, an accent by payment state, avatar and date, and keeps keyboard drag', () => {
  assert.ok(board.includes('#{row.id}'))
  assert.match(board, /PAYMENT_ACCENT\[row\.payment\.status\]/)
  assert.match(board, /<AssigneeAvatar\b/)
  assert.match(board, /formatImportTime\(row\.submitted_at\)/)
  assert.match(board, /line-clamp-2/)
  assert.match(board, /handleLabel=\{`Mover la solicitud/)
  assert.match(board, /aria-label=\{handleLabel\}/)
  assert.match(board, /Ver más/)
  assert.doesNotMatch(board, /#[0-9a-fA-F]{6}\b/)
})

test('the sheet is wide, sectioned and mounts the review and scheduling components inside their sections', () => {
  assert.match(sheet, /sm:max-w-2xl/)
  for (const title of ['Pago', 'Documentos migratorios', 'Materias y grupos', 'Beca y montos', 'Contacto', 'Historial y notas internas']) {
    assert.ok(sheet.includes(`title="${title}`), title)
  }
  const migration = sheet.indexOf('title="Documentos migratorios"')
  const subjects = sheet.indexOf('title="Materias y grupos"')
  const slotB = sheet.indexOf('<SubmissionReview studentId={data.student.id} />')
  const slotA = sheet.indexOf('<RecursadoScheduling request={data} />')
  assert.ok(slotB > migration && slotB < subjects)
  assert.ok(slotA > subjects)
})

test('the block reason is visible text next to the action, and the observe flow stays', () => {
  assert.match(sheet, /id="complete-block-reason"/)
  assert.match(sheet, /aria-describedby=\{footerReason/)
  for (const text of ['Marcar como realizada', 'Observar', 'Reabrir como pendiente', 'Tomar', 'Quitar', 'Asignar a']) assert.ok(`${sheet}${read('src/components/reenrollment/TicketParts.tsx')}`.includes(text), text)
  assert.match(sheet, /useState\(startObserving\)/)
})
