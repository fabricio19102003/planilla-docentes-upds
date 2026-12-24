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
  decisionArrived,
  dropProblem,
  fileKind,
  fileTypeLabel,
  fileProblem,
  formatSize,
  hasApproved,
  reasonProblem,
  rejectionReason,
  reviewRefetchInterval,
  staffStatusText,
  studentStatusText,
  submissionBadge,
  submissionTimeline,
  uploadPercent,
  uploadQueueState,
} from '../src/lib/migrationSubmissions.ts'
import { enablementSteps } from '../src/components/student/reenrollment/reenrollment-view.ts'
import { DOCUMENT_COPY, cedulaHint, documentLabel, documentNeeded, documentTimeline, sideOfError } from '../src/lib/studentDocument.ts'
import { loadStudentDictionary, makeTranslator } from '../src/i18n/student/core.ts'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

const TODAY = '2026-12-10'
await loadStudentDictionary('pt-BR')
const pt = makeTranslator('pt-BR')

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
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: '2027-03-05', rejection_reason: null }, TODAY), 'Aprobado (vence 05/03/2027)')
  assert.equal(studentStatusText({ status: 'aprobado', expires_on: null, rejection_reason: null }, TODAY), 'Aprobado')
  assert.equal(
    studentStatusText({ status: 'rechazado', expires_on: null, rejection_reason: 'Foto borrosa' }, TODAY),
    'Rechazado: Foto borrosa. Vuelve a subir el documento.',
  )
  assert.match(studentStatusText({ status: 'en_revision', expires_on: null, rejection_reason: null }, TODAY), /^En revisión/)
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
  const timeline = submissionTimeline(items, TODAY)
  assert.deepEqual(timeline.map((entry) => entry.item.id), [3, 2, 1])
  assert.deepEqual(timeline.map((entry) => entry.tone), ['warn', 'bad', 'bad'])
  assert.deepEqual(timeline.map((entry) => entry.title), ['En revisión', 'Rechazado', 'Rechazado'])
  assert.equal(timeline[1].text, 'Rechazado: Falta el reverso. Vuelve a subir el documento.')
  assert.deepEqual(timeline.map((entry) => entry.retry), [false, false, false], 'no retry while another document is in review')
  const rejectedOnly = submissionTimeline(items.slice(0, 1), TODAY)
  assert.equal(rejectedOnly[0].retry, true)
  const approved = submissionTimeline([{ id: 4, status: 'aprobado', rejection_reason: null, expires_on: '2027-03-05', created_at: '2026-12-06T10:00:00' }], TODAY)
  assert.equal(approved[0].tone, 'ok')
  assert.equal(approved[0].text, 'Aprobado (vence 05/03/2027)')
  assert.equal(approved[0].retry, false)
})

// ---- beui-components S3: the upload zone is the vendored beUI file-upload. ----

const raw = (path) => readFileSync(resolve(root, path), 'utf8')
const VENDORED = {
  components: [
    'file-upload.tsx', 'tooltip.tsx', 'tooltip-surface.tsx', 'tooltip/grace.ts', 'tooltip/positioner.tsx', 'tooltip/use-position.ts',
  ].map((name) => `src/components/beui/${name}`),
  lib: [
    'ease.ts', 'i18n.tsx', 'merge-refs.ts', 'layers.ts', 'touch.ts', 'hooks/use-dismiss.ts', 'hooks/use-hover-gesture.ts', 'hooks/use-tap-gesture.ts',
  ].map((name) => `src/lib/beui/${name}`),
}
const ALL_VENDORED = [...VENDORED.components, ...VENDORED.lib]

test('the queue row state follows the upload: waiting until submit, progress while sending, 100 when done, the message on error', () => {
  assert.deepEqual(uploadQueueState('idle', null), { status: 'queued', progress: 0 })
  assert.deepEqual(uploadQueueState('uploading', 42), { status: 'uploading', progress: 42 })
  assert.deepEqual(uploadQueueState('uploading', null), { status: 'uploading', progress: 0 }, 'unknown total: indeterminate, bar stays empty')
  assert.deepEqual(uploadQueueState('success', 80), { status: 'success', progress: 100 })
  assert.deepEqual(uploadQueueState('error', 80, 'Sin conexión'), { status: 'error', progress: 0, error: 'Sin conexión' })
  assert.deepEqual(uploadQueueState('error', null), { status: 'error', progress: 0, error: undefined })
})

test('every vendored beUI file keeps its MIT attribution and imports only SIPAD or vendored modules', () => {
  const allowed = ['@/components/beui/', '@/lib/beui/', '@/lib/utils']
  for (const path of ALL_VENDORED) {
    const source = raw(path)
    const header = source.slice(0, 400)
    assert.match(header, /beUI/, `${path} names beUI`)
    assert.match(header, /github\.com\/starc007\/ui-components/, `${path} names the repository`)
    assert.match(header, /MIT/, `${path} names the licence`)
    for (const match of source.matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
      assert.ok(allowed.some((prefix) => match[1].startsWith(prefix)), `${path} imports ${match[1]}`)
    }
    assert.doesNotMatch(source, /@\/components\/motion|@\/lib\/(ease|i18n|layers|touch|merge-refs|hooks)\b/, `${path} points at the vendored copies`)
  }
  assert.match(raw('src/components/beui/file-upload.tsx'), /import \{ cn \} from "@\/lib\/utils"/)
  assert.equal(JSON.parse(raw('package.json')).dependencies['@floating-ui/dom'] !== undefined, true)
})

test('vendored colours are SIPAD tokens: no beUI theme and no raw palette classes', () => {
  const theme = raw('src/index.css')
  const names = ['background', 'foreground', 'muted', 'muted-foreground', 'border', 'primary', 'destructive', 'success', 'warning', 'ring', 'accent', 'card', 'popover', 'input', 'secondary']
  for (const path of VENDORED.components) {
    const source = raw(path)
    assert.doesNotMatch(source, /\b(?:bg|text|border|ring|fill|stroke)-(?:emerald|green|red|amber|yellow|blue|slate|gray|zinc|neutral|stone)-\d/, `${path} uses a raw palette colour`)
    for (const match of source.matchAll(/\b(?:bg|text|border|ring)-([a-z]+(?:-foreground)?)(?=[\s"'/:\]])/g)) {
      if (names.includes(match[1])) assert.ok(theme.includes(`--color-${match[1]}:`), `${path}: ${match[0]} has no SIPAD token`)
    }
  }
  assert.match(raw('src/components/beui/file-upload.tsx'), /text-success/)
  assert.match(raw('src/components/beui/file-upload.tsx'), /bg-success/)
  assert.match(raw('src/components/beui/file-upload.tsx'), /text-destructive/)
  assert.doesNotMatch(raw('src/index.css'), /beui/i, 'beUI theme is not installed')
})

test('the vendored upload is a keyboard-operable drop zone with drag and drop, browse, retry, remove and reduced motion', () => {
  const upload = raw('src/components/beui/file-upload.tsx')
  assert.match(upload, /<button\s+type="button"/, 'the zone is a native button: Enter and Space open the picker')
  assert.match(upload, /inputRef\.current\?\.click\(\)/)
  for (const handler of ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop']) assert.ok(upload.includes(handler), handler)
  assert.match(upload, /type="file"/)
  assert.match(upload, /useReducedMotion/)
  assert.match(upload, /focus-visible:ring/)
  assert.match(upload, /role="progressbar"/)
  for (const part of ['onRetry', 'onRemove', 'onFilesAdded', 'maxFiles', 'multiple']) assert.ok(upload.includes(part), part)
})

test('the migration drop zone wraps FileUpload: one file, accepted types, validation, paste, retry and remove', () => {
  const zone = read('src/components/student/migration/DropZone.tsx')
  assert.match(zone, /from '@\/components\/beui\/file-upload'/)
  assert.match(zone, /<FileUpload\b/)
  assert.match(zone, /multiple=\{false\}/)
  assert.match(zone, /maxFiles=\{1\}/)
  assert.match(zone, /accept=\{ACCEPT\}/)
  for (const prop of ['onFilesAdded', 'onRetry', 'onRemove']) assert.ok(zone.includes(prop), prop)
  assert.match(zone, /uploadQueueState\(/, 'the row shows the real upload state')
  assert.match(zone, /fileProblem\(/, 'type and size validated with the student messages')
  assert.match(zone, /dropProblem\(/, 'several files at once ask for one at a time')
  assert.match(zone, /onDropCapture/, 'counts the files of a drop before the queue keeps the first')
  assert.match(zone, /addEventListener\('paste'/, 'a pasted screenshot or file reaches the queue')
  assert.match(zone, /clipboardData/)
  assert.match(zone, /role="alert"/)
  assert.match(zone, /LocaleProvider/, 'sizes read in the student language')
  assert.match(zone, /Arrastra tu documento aquí o toca para elegirlo/)
  assert.doesNotMatch(zone, /role="button"|URL\.createObjectURL/, 'the old hand-made zone and thumbnail are gone')
})

test('the card queues the file on add and sends it only on submit; real progress, abort on remove, retry', () => {
  const card = read('src/components/student/migration/MigrationSubmissionCard.tsx')
  assert.match(card, /Documento recibido/)
  assert.match(card, /aria-live="polite"|role="status"/)
  assert.match(card, /onProgress/)
  assert.match(card, /phase=\{phase\}/)
  assert.match(card, /percent=\{percent\}/)
  assert.match(card, /AbortController/)
  assert.match(card, /signal/)
  const zone = card.match(/<DropZone\b[\s\S]*?\/>/)?.[0] ?? ''
  assert.ok(zone, 'the card renders the DropZone')
  assert.doesNotMatch(zone, /mutate/, 'adding a file never uploads it')
  const submit = card.match(/onSubmit=\{[\s\S]*?\n {6}\}\}/)?.[0] ?? ''
  assert.match(submit, /send\(\)/, 'the submit button starts the upload')
  assert.match(card, /const send = \(\) => \{[\s\S]*?upload\.mutate\(/, 'send is the only caller of the upload')
  assert.equal(card.match(/upload\.mutate\(/g)?.length, 1)
  assert.match(card, /onRetry=\{send\}/, 'retry sends the queued file again')
  assert.match(card, /onRemove=\{[^}]*abort\(\)/, 'remove cancels a running upload')
  assert.match(card, /type="submit"/)
  assert.match(card, /Subir documento/)
  assert.match(card, /disabled=\{!ready\}/, 'the document type and a valid file are needed to submit')
  const hook = read('src/api/hooks/useStudentMigrationSubmissions.ts')
  assert.match(hook, /onUploadProgress/)
  assert.match(hook, /signal: input\.signal/)
})

test('the upload texts exist in Spanish and Portuguese, neutral and without the retired keys', () => {
  const sources = ['DropZone.tsx', 'MigrationSubmissionCard.tsx'].map((name) => raw(`src/components/student/migration/${name}`)).join('\n')
  const used = [...new Set([...sources.matchAll(/'(upl\.[\w.]+)'/g)].map((match) => match[1]))]
  assert.ok(used.length >= 5, 'the zone reads its texts from upl.* keys')
  for (const key of used) {
    assert.ok(key in es, `${key} in es`)
    assert.ok(key in ptBR, `${key} in pt-BR`)
  }
  for (const key of ['upl.browse', 'upl.uploading', 'upl.success', 'upl.error', 'upl.retry', 'upl.remove', 'upl.progress', 'upl.limitTitle', 'upl.limitDescription', 'upl.input', 'upl.queued']) {
    assert.ok(used.includes(key), `${key} is wired into the upload`)
  }
  assert.equal(es['upl.retry'], 'Reintentar la subida de {name}')
  assert.equal(es['upl.remove'], 'Quitar {name}')
  for (const key of ['drop.over', 'drop.change', 'drop.remove', 'msc.uploading', 'msc.uploadingShort']) {
    assert.ok(!(key in es) && !(key in ptBR), `${key} is retired`)
  }
})

test('the old hand-made zone styles are gone and the remaining motion respects reduced motion', () => {
  const css = read('src/styles/student/gates.css')
  assert.doesNotMatch(css, /\.gt-drop|\.gt-file|\.gt-progress/)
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
  const hint = (over) => uploadHint({ alternative: 'visto_fronterizo', file: { size: 1 }, problem: null, consent: true, declaration: true, ...over })
  assert.equal(hint({ alternative: null, file: null, consent: false }), 'Elige primero qué documento vas a subir.')
  assert.equal(hint({ file: null, consent: false }), 'Elige el archivo para continuar.')
  assert.equal(hint({ alternative: null, problem: 'El archivo es muy grande' }), null)
  assert.equal(hint({ consent: false }), 'Marca la casilla que autoriza el uso de tu documento.')
  assert.equal(hint({ declaration: false }), 'Marca la casilla que declara que tu documento es auténtico.')
  assert.equal(hint({}), null)
})

// ---- ai-migratory-review S8, S9, S10. ----

const approval = (over = {}) => ({ id: 1, status: 'aprobado', rejection_reason: null, expires_on: '2026-12-09', created_at: '2026-12-01T10:00:00', ...over })

test('S10 an expired approval reads as expired with its date and offers to upload again; the last valid day still counts', () => {
  const [expired] = submissionTimeline([approval()], TODAY)
  assert.deepEqual([expired.title, expired.text, expired.tone, expired.retry], ['Vencido', 'Tu documento venció el 09/12/2026.', 'bad', true])
  const [lastDay] = submissionTimeline([approval({ expires_on: TODAY })], TODAY)
  assert.deepEqual([lastDay.title, lastDay.text, lastDay.tone, lastDay.retry], ['Aprobado', 'Aprobado (vence 10/12/2026)', 'ok', false])
  assert.equal(submissionTimeline([approval({ expires_on: null })], TODAY)[0].title, 'Aprobado')
  const inReview = submissionTimeline([approval(), approval({ id: 2, status: 'en_revision', expires_on: null, created_at: '2026-12-10T10:00:00' })], TODAY)
  assert.deepEqual(inReview.map((entry) => [entry.title, entry.retry]), [['En revisión', false], ['Vencido', false]])
  const stillValid = submissionTimeline([approval({ expires_on: null }), approval({ id: 2, status: 'rechazado', expires_on: null, created_at: '2026-12-10T10:00:00' })], TODAY)
  assert.equal(stillValid[0].retry, false, 'a valid approval leaves nothing to upload')
})

test('a rejection keeps the lines of its reason and does not double the final period', () => {
  const text = studentStatusText({ status: 'rechazado', expires_on: null, rejection_reason: 'La imagen se ve borrosa.\nEl documento está vencido.' }, TODAY)
  assert.equal(text, 'Rechazado: La imagen se ve borrosa.\nEl documento está vencido. Vuelve a subir el documento.')
  assert.match(raw('src/styles/student/gates.css'), /\.gt-tl-text \{[^}]*white-space: pre-line/)
  assert.match(raw('src/styles/student/gates.css'), /\.gt-step-text \{[^}]*white-space: pre-line/)
})

test('the submissions are polled every 30 s only while one is in review', () => {
  assert.equal(reviewRefetchInterval([{ status: 'rechazado' }, { status: 'en_revision' }]), 30_000)
  assert.equal(reviewRefetchInterval([{ status: 'aprobado' }]), false)
  assert.equal(reviewRefetchInterval([]), false)
  assert.match(raw('src/api/hooks/useStudentMigrationSubmissions.ts'), /STUDENT_REFETCH_MS/, 'the student portal asks each minute')
  assert.equal(reviewRefetchInterval(undefined), false)
})

test('a decision arrives when a document that was in review no longer is', () => {
  const review = [{ id: 1, status: 'en_revision' }]
  assert.equal(decisionArrived(review, [{ id: 1, status: 'aprobado' }]), true)
  assert.equal(decisionArrived(review, [{ id: 1, status: 'rechazado' }]), true)
  assert.equal(decisionArrived(review, review), false)
  assert.equal(decisionArrived(undefined, [{ id: 1, status: 'aprobado' }]), false, 'the first load is not news')
  assert.equal(decisionArrived([{ id: 1, status: 'rechazado' }], [{ id: 2, status: 'en_revision' }]), false)
})

test('S9, S12 the authorization and the declaration are two unchecked boxes with their full text, and the version comes from the listing', () => {
  assert.match(es['msc.consent'], /^Autorizo a la Universidad Privada Domingo Savio \(UPDS\) .*Registro puede revisarlos\.$/)
  assert.match(es['msc.declare'], /^Declaro que el documento es mío, auténtico.*académicas, civiles y penales/)
  assert.match(ptBR['msc.consent'], /^Autorizo a Universidad Privada Domingo Savio \(UPDS\) .*Registro pode analisá-los\.$/)
  assert.match(ptBR['msc.declare'], /^Declaro que o documento é meu, autêntico.*acadêmicas, cíveis e penais/)
  // The staff-facing legal document is the record of each version: each kind carries the words of its own section.
  const legal = raw('../docs/legal/declaracion-documentos-migratorios.md')
  const part = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined)
  const migratory = legal.slice(0, legal.indexOf('## Cédula de identidad'))
  const cedula = part(legal, '## Cédula de identidad', '## Puntos para asesoría legal')
  const sections = {
    migratorio: { es: part(migratory, '## Español', '## Portugués'), 'pt-BR': part(migratory, '## Portugués') },
    cedula: { es: part(cedula, '### Español', '### Portugués'), 'pt-BR': part(cedula, '### Portugués') },
  }
  for (const kind of ['migratorio', 'cedula']) {
    const { consent, declare, details } = DOCUMENT_COPY[kind]
    assert.equal(details.length, 4, `${kind}: liability, outcome, law, data`)
    for (const [lang, messages] of [['es', es], ['pt-BR', ptBR]]) {
      for (const key of [consent, declare, ...details]) assert.ok(sections[kind][lang].includes(messages[key]), `${kind} ${lang} ${key} is not in its legal section`)
    }
  }
  const card = raw('src/components/student/migration/MigrationSubmissionCard.tsx')
  assert.match(card, /<UploadTerms/)
  const hook = raw('src/api/hooks/useStudentMigrationSubmissions.ts')
  assert.match(hook, /form\.append\('consent_version', input\.consentVersion\)/)
  for (const source of [card, hook]) assert.doesNotMatch(source, /\d{4}-\d{2}['"]/, 'no hard-coded consent version')
})

test('S10 the card decides «approved» by status and expiry with the Bolivia date; polling never runs in a hidden tab', () => {
  const card = raw('src/components/student/migration/MigrationSubmissionCard.tsx')
  assert.match(card, /hasApproved\(items, today\)/)
  assert.match(card, /getTodayInBolivia\(/)
  const hook = raw('src/api/hooks/useStudentMigrationSubmissions.ts')
  assert.match(hook, /reviewRefetchInterval\(/)
  assert.match(hook, /refetchIntervalInBackground: false/)
})

test('a failed upload shows its message in the error colour', () => {
  assert.match(raw('src/components/student/migration/DropZone.tsx'), /phase === 'error' \? \{ meta: 'text-destructive-foreground' \}/)
})

test('the enablement step says an expired approval expired, and keeps the reason of a newer rejection', () => {
  const view = (status) => ({ gates: { is_foreign: true, document_status: status, step: 'documento' }, request: null })
  const expired = { id: 1, status: 'aprobado', expires_on: '2020-03-05', rejection_reason: null }
  const step = enablementSteps(view('vencido'), [expired]).steps[0]
  assert.equal(step.status, 'Vencido')
  assert.match(step.text, /^Tu documento venció el 05\/03\/2020\. Súbelo de nuevo/)
  const rejected = { id: 2, status: 'rechazado', expires_on: null, rejection_reason: 'La imagen se ve borrosa.' }
  const newer = enablementSteps(view('rechazado'), [expired, rejected]).steps[0]
  assert.equal(newer.status, 'Rechazado')
  assert.equal(newer.text, 'Registro rechazó tu documento: La imagen se ve borrosa. Súbelo de nuevo.')
})

test('a rejection reason never doubles the period of the sentence around it', () => {
  assert.equal(rejectionReason({ rejection_reason: ' Se ve borrosa. ' }), 'Se ve borrosa')
  assert.equal(rejectionReason({ rejection_reason: null }), 'sin motivo')
})

// ---- enrollment-order S1: nationals upload their cédula de identidad, front and back. ----

test('S1 each kind of document has its own title, lead, consent and declaration', () => {
  assert.equal(es[DOCUMENT_COPY.cedula.title], 'Tu cédula de identidad')
  assert.equal(es[DOCUMENT_COPY.migratorio.title], 'Tu documento migratorio')
  assert.match(es[DOCUMENT_COPY.cedula.lead], /anverso y el reverso/)
  assert.match(es[DOCUMENT_COPY.cedula.consent], /verificar mi identidad/)
  assert.doesNotMatch(es[DOCUMENT_COPY.cedula.consent], /migratori/)
  assert.match(es[DOCUMENT_COPY.migratorio.consent], /situación migratoria/)
})

test('S1 a server error names the side it is about, in both languages', () => {
  assert.equal(sideOfError('Anverso: El archivo está vacío'), 'front')
  assert.equal(sideOfError('Reverso: El archivo supera el tamaño máximo de 10 MB'), 'back')
  assert.equal(sideOfError('Frente: O arquivo está vazio'), 'front')
  assert.equal(sideOfError('Verso: O arquivo está vazio'), 'back')
  assert.equal(sideOfError('Alcanzaste el máximo de 5 envíos en 24 horas.'), null)
  assert.equal(sideOfError(null), null)
})

test('S1 the cédula form asks for one thing at a time: front, back, then both boxes', () => {
  const hint = (over) => cedulaHint({ front: {}, back: {}, frontProblem: null, backProblem: null, consent: true, declaration: true, ...over })
  assert.equal(hint({ front: null, back: null, consent: false }), 'Elige la foto o el PDF del anverso.')
  assert.equal(hint({ back: null }), 'Elige la foto o el PDF del reverso.')
  assert.equal(hint({ backProblem: 'muy grande' }), null)
  assert.equal(hint({ consent: false }), 'Marca la casilla que autoriza el uso de tu documento.')
  assert.equal(hint({ declaration: false }), 'Marca la casilla que declara que tu documento es auténtico.')
  assert.equal(hint({}), null)
})

test('S1 the upload is needed without a document or when it was rejected or expired', () => {
  for (const status of ['sin_documento', 'rechazado', 'vencido']) assert.equal(documentNeeded(status), true)
  for (const status of ['en_revision', 'aprobado', undefined, 'otro']) assert.equal(documentNeeded(status), false)
})

test('S1 the cédula reads by its name in the list of documents', () => {
  assert.equal(documentLabel('cedula_identidad'), 'Cédula de identidad')
  assert.equal(documentLabel('cedula_identidad', pt), 'Cédula de identidade')
  assert.equal(documentLabel('visto_fronterizo'), es['mig.alt.visto_fronterizo.label'])
  assert.equal(documentLabel('algo_nuevo'), 'Archivo')
  const [entry] = documentTimeline([{ id: 1, alternative: 'cedula_identidad', status: 'rechazado', rejection_reason: 'Borrosa', expires_on: null, created_at: '2026-12-01T10:00:00' }], TODAY)
  assert.deepEqual([entry.item.alternative, entry.title, entry.retry], ['cedula_identidad', 'Rechazado', true])
})

test('S1 the card sends both sides together under one button, with a camera button for phones', () => {
  const hook = raw('src/api/hooks/useStudentMigrationSubmissions.ts')
  assert.match(hook, /form\.append\('file_back', input\.fileBack\)/)
  assert.match(hook, /side=/)
  const card = raw('src/components/student/migration/MigrationSubmissionCard.tsx')
  assert.match(card, /document_kind/)
  assert.match(card, /doc\.front/)
  assert.match(card, /doc\.back/)
  const zone = raw('src/components/student/migration/DropZone.tsx')
  assert.match(zone, /capture="environment"/)
  assert.match(zone, /useFinePointer\(/)
  assert.equal(es['doc.front'], 'Anverso')
  assert.equal(es['doc.back'], 'Reverso')
})
