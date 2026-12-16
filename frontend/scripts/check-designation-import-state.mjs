import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
// The designation import lives only on the Designaciones page; Subir biométrico just links there.
const page = readFileSync(resolve(root, 'src/components/designations/DesignationImportWizard.tsx'), 'utf8')
const uploadPage = readFileSync(resolve(root, 'src/pages/UploadPage.tsx'), 'utf8')
const hooks = readFileSync(resolve(root, 'src/api/hooks/useBiometric.ts'), 'utf8')
const types = readFileSync(resolve(root, 'src/api/types.ts'), 'utf8')

assert.match(hooks, /\/uploads\/designations\/preview\?academic_period=/)
assert.match(hooks, /confirmation_digest=/)
assert.match(hooks, /if \(!payload\.confirmation_digest\)/)
assert.doesNotMatch(hooks, /academic_period \?\? ['"]I\/2026['"]/)

assert.match(page, /Generar vista previa/)
assert.match(page, /Confirmar e importar/)
assert.match(page, /desPreview\?\.can_apply/)
assert.match(page, /confirmation_digest: desPreview\.digest/)
assert.match(page, /setDesPreview\(null\)/)
assert.match(page, /no lo activa automáticamente/)

// New teacher accounts get their own temporary password, shown once and never kept after the dialog closes.
const credentialsDialog = readFileSync(resolve(root, 'src/components/designations/TeacherCredentialsDialog.tsx'), 'utf8')
assert.match(page, /<TeacherCredentialsDialog credentials=\{credentials\} onClose=\{closeCredentials\}/)
assert.match(page, /teacher_credentials: created = \[\], \.\.\.summary/)
assert.match(page, /onImported\?\.\(summary\)/)
assert.match(page, /const closeCredentials = \(\) => \{ setCredentials\(\[\]\); uploadDesignations\.reset\(\) \}/)
assert.doesNotMatch(page, /restablecimiento de su contraseña/)
assert.match(credentialsDialog, /Cópialas ahora: esta es la única vez que se muestran/)
assert.match(credentialsDialog, /teacherCredentialsCsv/)

assert.doesNotMatch(uploadPage, /DesignationImportWizard/)
assert.match(uploadPage, /to="\/designations"/)
assert.match(readFileSync(resolve(root, 'src/pages/DesignationsPage.tsx'), 'utf8'), /<DesignationImportWizard /)

assert.match(types, /interface DesignationImportPreview/)
assert.match(types, /teacher_credentials\?: DesignationTeacherCredential\[\]/)
assert.match(types, /can_apply: boolean/)
assert.match(types, /conflicts: number/)

console.log('Designation import preview/apply UI contract: OK')
