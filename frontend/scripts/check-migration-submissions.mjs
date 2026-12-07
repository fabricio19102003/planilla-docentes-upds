import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ALTERNATIVES,
  ALTERNATIVE_LABELS,
  MAX_FILE_BYTES,
  canUpload,
  fileProblem,
  formatSize,
  hasApproved,
  reasonProblem,
  staffStatusText,
  studentStatusText,
  submissionBadge,
} from '../src/lib/migrationSubmissions.ts'

test('the three alternatives keep the user wording', () => {
  assert.deepEqual(ALTERNATIVES, ['visto_fronterizo', 'documento_mercosur', 'constancia_tramite'])
  assert.equal(ALTERNATIVE_LABELS.visto_fronterizo, 'Tarjeta vecinal fronteriza (visto fronterizo)')
  assert.equal(ALTERNATIVE_LABELS.documento_mercosur, 'Residencia MERCOSUR (documento MERCOSUR)')
  assert.match(ALTERNATIVE_LABELS.constancia_tramite, /^Hoja de entrada a trámite/)
})

test('file validation mirrors the server limits', () => {
  assert.equal(fileProblem({ size: 1000, type: 'application/pdf' }), null)
  assert.equal(fileProblem({ size: MAX_FILE_BYTES, type: 'image/webp' }), null)
  assert.match(fileProblem(null), /Elegí un archivo/)
  assert.match(fileProblem({ size: 0, type: 'image/png' }), /vacío/)
  assert.match(fileProblem({ size: MAX_FILE_BYTES + 1, type: 'image/png' }), /máximo es 10 MB/)
  assert.match(fileProblem({ size: 10, type: 'image/gif' }), /PDF o una foto/)
})

test('sizes are readable', () => {
  assert.equal(formatSize(512), '512 B')
  assert.equal(formatSize(2048), '2 KB')
  assert.equal(formatSize(10 * 1024 * 1024), '10 MB')
  assert.equal(formatSize(1.5 * 1024 * 1024), '1.5 MB')
})

test('status badges and texts', () => {
  assert.deepEqual(submissionBadge('en_revision'), { label: 'En revisión', variant: 'warning' })
  assert.deepEqual(submissionBadge('aprobado'), { label: 'Aprobado', variant: 'success' })
  assert.deepEqual(submissionBadge('rechazado'), { label: 'Rechazado', variant: 'error' })
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: '2027-03-05', rejection_reason: null }), 'Aprobado (vence 05/03/2027)')
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: null, rejection_reason: null }), 'Aprobado')
  assert.equal(
    studentStatusText({ status: 'rechazado', expires_on: null, rejection_reason: 'Foto borrosa' }),
    'Rechazado: Foto borrosa. Volvé a subir el documento.',
  )
  assert.match(studentStatusText({ status: 'en_revision', expires_on: null, rejection_reason: null }), /^En revisión/)
  assert.equal(staffStatusText({ status: 'aprobado', expires_on: null, rejection_reason: null }), 'Aprobado, sin vencimiento')
})

test('the rejection reason needs 5 to 500 characters', () => {
  assert.notEqual(reasonProblem('   abc  '), null)
  assert.equal(reasonProblem('Foto borrosa'), null)
  assert.notEqual(reasonProblem('x'.repeat(501)), null)
})

test('upload is blocked only while a document is in review; approval depends on expiry', () => {
  assert.equal(canUpload([]), true)
  assert.equal(canUpload([{ status: 'rechazado' }]), true)
  assert.equal(canUpload([{ status: 'en_revision' }]), false)
  assert.equal(hasApproved([{ status: 'aprobado', expires_on: null }], '2026-12-10'), true)
  assert.equal(hasApproved([{ status: 'aprobado', expires_on: '2026-12-09' }], '2026-12-10'), false)
  assert.equal(hasApproved([{ status: 'aprobado', expires_on: '2026-12-10' }], '2026-12-10'), true)
  assert.equal(hasApproved([{ status: 'en_revision', expires_on: null }], '2026-12-10'), false)
})
