import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { resetConfirmSummary, resetDoneMessage } from '../src/components/teachers/sharedPasswordResetCopy.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

test('the confirmation shows how many teachers are affected and says the CSV comes once', () => {
  const summary = resetConfirmSummary(32)
  assert.equal(summary.confirmLabel, 'Generar y descargar CSV')
  assert.deepEqual(summary.rows, [{ label: 'Docentes afectados', value: '32' }])
  assert.match(summary.consequence, /clave temporal distinta/)
  assert.match(summary.consequence, /compartida deja de funcionar/)
  assert.match(summary.consequence, /descárgalo ahora/)
  assert.match(summary.consequence, /no se puede volver a descargar/)
  assert.match(summary.warning, /claves del CSV anterior dejan de servir/)
})

test('the done message names the file and the count with the right plural', () => {
  assert.match(resetDoneMessage(1), /^Se descargó el CSV con la clave de 1 docente\./)
  assert.match(resetDoneMessage(32), /^Se descargó el CSV con las claves de 32 docentes\./)
  assert.match(resetDoneMessage(32), /Guárdalo ahora/)
})

test('the hooks call the admin endpoints and keep the CSV out of the query cache', () => {
  const hooks = read('src/api/hooks/useUsers.ts')
  assert.match(hooks, /SHARED_PASSWORD_URL = '\/users\/teacher-access\/shared-password'/)
  assert.match(hooks, /api\.get<SharedPasswordPreview>\(`\$\{SHARED_PASSWORD_URL\}\/preview`\)/)
  assert.match(hooks, /api\.post<Blob>\(`\$\{SHARED_PASSWORD_URL\}\/reset`/)
  assert.match(hooks, /responseType: 'blob'/)
  assert.match(hooks, /gcTime: 0/)
  assert.doesNotMatch(hooks, /localStorage|sessionStorage/)
})

test('the users screen offers the action through the shared confirm dialog, with no copy of the credentials helpers', () => {
  const page = read('src/pages/UsersPage.tsx')
  const control = read('src/components/teachers/SharedPasswordReset.tsx')
  assert.match(page, /import \{ SharedPasswordReset \} from '@\/components\/teachers\/SharedPasswordReset'/)
  assert.match(page, /<SharedPasswordReset \/>/)
  assert.match(control, /import \{ ConfirmAlertDialog \} from '@\/components\/shared\/ConfirmAlertDialog'/)
  assert.match(control, /useSharedPasswordPreview\(open\)/)
  assert.match(control, /role="status"/)
  assert.doesNotMatch(control, /window\.confirm|temporary_password|createObjectURL/)
})
