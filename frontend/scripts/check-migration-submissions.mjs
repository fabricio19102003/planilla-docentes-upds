import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { expandMessages } from './check-student-i18n-source.mjs'

import {
  ALTERNATIVES,
  ALTERNATIVE_CARDS,
  ALTERNATIVE_LABELS,
  MAX_FILE_BYTES,
  canUpload,
  dropProblem,
  fileKind,
  fileTypeLabel,
  fileProblem,
  formatSize,
  hasApproved,
  reasonProblem,
  staffStatusText,
  studentStatusText,
  submissionBadge,
  submissionTimeline,
  uploadPercent,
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
  assert.match(fileProblem(null), /Elige un archivo/)
  assert.match(fileProblem({ size: 0, type: 'image/png' }), /vacío/)
  assert.match(fileProblem({ size: MAX_FILE_BYTES + 1, type: 'image/png' }), /máximo es 10 MB/)
  assert.match(fileProblem({ size: 10, type: 'image/gif' }), /PDF o una foto/)
})

test('sizes are readable', () => {
  assert.equal(formatSize(512), '512 B')
  assert.equal(formatSize(2048), '2 KB')
  assert.equal(formatSize(10 * 1024 * 1024), '10 MB')
  assert.equal(formatSize(1.5 * 1024 * 1024), '1,5 MB')
})

test('status badges and texts', () => {
  assert.deepEqual(submissionBadge('en_revision'), { label: 'En revisión', variant: 'warning' })
  assert.deepEqual(submissionBadge('aprobado'), { label: 'Aprobado', variant: 'success' })
  assert.deepEqual(submissionBadge('rechazado'), { label: 'Rechazado', variant: 'error' })
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: '2027-03-05', rejection_reason: null }), 'Aprobado (vence 05/03/2027)')
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: null, rejection_reason: null }), 'Aprobado')
  assert.equal(
    studentStatusText({ status: 'rechazado', expires_on: null, rejection_reason: 'Foto borrosa' }),
    'Rechazado: Foto borrosa. Vuelve a subir el documento.',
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

// student-portal-polish S1: drag-and-drop zone, alternative cards, preview, progress, timeline.

const root = resolve(import.meta.dirname, '..')
const read = (path) => expandMessages(readFileSync(resolve(root, path), 'utf8'))

test('every alternative has a card with a title, a description and an icon', () => {
  for (const value of ALTERNATIVES) {
    const card = ALTERNATIVE_CARDS[value]
    assert.ok(card.title.length > 0 && card.description.length > 10, value)
    assert.ok(['id-card', 'passport', 'file-clock'].includes(card.icon), value)
  }
  assert.equal(new Set(ALTERNATIVES.map((value) => ALTERNATIVE_CARDS[value].icon)).size, 3)
})

test('the upload progress is a whole percent between 0 and 100, or unknown without a total', () => {
  assert.equal(uploadPercent(0, 200), 0)
  assert.equal(uploadPercent(50, 200), 25)
  assert.equal(uploadPercent(333, 1000), 33)
  assert.equal(uploadPercent(300, 200), 100)
  assert.equal(uploadPercent(10, undefined), null)
  assert.equal(uploadPercent(10, 0), null)
})

test('the file kind and its short label drive the preview', () => {
  assert.equal(fileKind('application/pdf'), 'pdf')
  assert.equal(fileKind('image/png'), 'image')
  assert.equal(fileKind('image/webp'), 'image')
  assert.equal(fileKind('text/plain'), 'other')
  assert.equal(fileTypeLabel('application/pdf'), 'PDF')
  assert.equal(fileTypeLabel('image/jpeg'), 'JPG')
  assert.equal(fileTypeLabel('image/png'), 'PNG')
  assert.equal(fileTypeLabel('image/webp'), 'WebP')
  assert.equal(fileTypeLabel('text/plain'), 'Archivo')
})

test('dropping more than one file asks for one at a time; one file or none is fine', () => {
  assert.equal(dropProblem(1), null)
  assert.equal(dropProblem(0), null)
  assert.match(dropProblem(2), /un solo archivo/i)
})

test('the timeline lists the newest submission first with its tone and text, and only the latest rejection offers a retry', () => {
  const items = [
    { id: 1, status: 'rechazado', rejection_reason: 'Foto borrosa', expires_on: null, created_at: '2026-12-01T10:00:00' },
    { id: 3, status: 'en_revision', rejection_reason: null, expires_on: null, created_at: '2026-12-05T10:00:00' },
    { id: 2, status: 'rechazado', rejection_reason: 'Falta el reverso', expires_on: null, created_at: '2026-12-03T10:00:00' },
  ]
  const timeline = submissionTimeline(items)
  assert.deepEqual(timeline.map((entry) => entry.item.id), [3, 2, 1])
  assert.deepEqual(timeline.map((entry) => entry.tone), ['warn', 'bad', 'bad'])
  assert.deepEqual(timeline.map((entry) => entry.title), ['En revisión', 'Rechazado', 'Rechazado'])
  assert.equal(timeline[1].text, 'Rechazado: Falta el reverso. Vuelve a subir el documento.')
  assert.deepEqual(timeline.map((entry) => entry.retry), [false, false, false], 'no retry while another document is in review')
  const rejectedOnly = submissionTimeline(items.slice(0, 1))
  assert.equal(rejectedOnly[0].retry, true)
  const approved = submissionTimeline([{ id: 4, status: 'aprobado', rejection_reason: null, expires_on: '2027-03-05', created_at: '2026-12-06T10:00:00' }])
  assert.equal(approved[0].tone, 'ok')
  assert.equal(approved[0].text, 'Aprobado (vence 05/03/2027)')
  assert.equal(approved[0].retry, false)
})

test('the upload card is a keyboard-operable drop zone with progress, preview, success and reduced motion', () => {
  const zone = read('src/components/student/migration/DropZone.tsx')
  for (const handler of ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop']) assert.ok(zone.includes(handler), handler)
  assert.match(zone, /onKeyDown/)
  assert.match(zone, /'Enter'/)
  assert.match(zone, /' '/)
  assert.match(zone, /role="button"/)
  assert.match(zone, /URL\.createObjectURL/)
  assert.match(zone, /URL\.revokeObjectURL/)
  const card = read('src/components/student/migration/MigrationSubmissionCard.tsx')
  assert.match(card, /Documento recibido/)
  assert.match(card, /aria-live="polite"|role="status"/)
  assert.match(card, /onProgress/)
  const hook = read('src/api/hooks/useStudentMigrationSubmissions.ts')
  assert.match(hook, /onUploadProgress/)
  const css = read('src/styles/student/gates.css')
  assert.match(css, /\.gt-drop\[data-over='true'\]/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /focus-visible/)
})

// ---- student-ux-pass S6 (H19): one message at a time and sizes with comma decimals. ----

import { uploadHint } from '../src/lib/migrationSubmissions.ts'

test('sizes use the es-BO decimal comma («10,5 MB») and drop a trailing ,0', () => {
  assert.equal(formatSize(10.5 * 1024 * 1024), '10,5 MB')
  assert.equal(formatSize(10 * 1024 * 1024), '10 MB')
  assert.equal(formatSize(1.04 * 1024 * 1024), '1 MB')
  assert.match(fileProblem({ size: 10.5 * 1024 * 1024, type: 'image/png' }), /10,5 MB/)
})

test('the upload form shows one message at a time: a file problem hides the «elige primero» hint', () => {
  assert.equal(uploadHint({ alternative: null, file: null, problem: null }), 'Elige primero qué documento vas a subir.')
  assert.equal(uploadHint({ alternative: 'visto_fronterizo', file: null, problem: null }), 'Elige el archivo para continuar.')
  assert.equal(uploadHint({ alternative: null, file: { size: 1 }, problem: 'El archivo es muy grande' }), null)
  assert.equal(uploadHint({ alternative: 'visto_fronterizo', file: { size: 1 }, problem: null }), null)
})
