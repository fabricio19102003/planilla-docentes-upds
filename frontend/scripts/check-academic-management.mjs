import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  academicCollectionRequest,
  availabilityPayload,
  catalogUsageRequest,
  catalogUsageText,
  deactivationSummary,
  normalizeClassroomResources,
  optionalPositiveInteger,
  teacherAvailabilityRequest,
  teacherSearchRequest,
} from '../src/lib/academicManagementState.ts'

import {
  CATEGORY_OPTIONS, UNCLASSIFIED, categoryFromForm, categoryLabel, categoryToForm, pickerSubject, unclassifiedProblem,
} from '../src/components/academic/subjectCategory.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const app = read('src/App.tsx')
// Navigation entries live in the shared nav definition consumed by the sidebar.
const sidebar = read('src/lib/navigation.ts')
const page = read('src/pages/AcademicManagementPage.tsx')
const hooks = read('src/api/hooks/useAcademicManagement.ts')
const types = read('src/api/types.ts')
const state = read('src/lib/academicManagementState.ts')

test('registers the protected route and admin navigation entry', () => {
  assert.match(app, /path="academic-management"/)
  assert.match(app, /<AcademicManagementPage/)
  assert.match(sidebar, /to: '\/academic-management'/)
  assert.match(sidebar, /label: 'Gestión académica'/)
})

test('covers all six academic management sections and API resources', () => {
  for (const [value, resource] of [
    ['programs', 'programs'], ['subjects', 'subjects'], ['offerings', 'offerings'],
    ['groups', 'groups'], ['classrooms', 'classrooms'], ['availability', 'availability'],
  ]) {
    assert.match(page, new RegExp(`value="${value}"`))
    assert.match(hooks, new RegExp(`'${resource}'`))
  }
  assert.match(hooks, /\/admin\/academic-management/)
  assert.match(types, /interface TeacherAvailability/)
})

test('builds bounded collection, availability, and teacher-search query contracts', () => {
  assert.deepEqual(academicCollectionRequest('programs'), {
    queryKey: ['academic-management', 'programs'],
    url: '/admin/academic-management/programs',
  })
  assert.deepEqual(teacherAvailabilityRequest('CI-1', 'II/2026'), {
    queryKey: ['academic-management', 'availability', 'CI-1', 'II/2026'],
    url: '/admin/academic-management/availability',
    params: { teacher_ci: 'CI-1', academic_period: 'II/2026' },
    enabled: true,
  })
  assert.equal(teacherAvailabilityRequest('', 'II/2026').enabled, false)
  assert.deepEqual(teacherSearchRequest('Ana', 3).params, {
    search: 'Ana', page: 3, per_page: 20,
  })
  assert.match(hooks, /useAcademicTeacherSearch/)
  assert.match(hooks, /placeholderData: \(previous\) => previous/)
})

test('normalizes form state and constructs availability payloads', () => {
  assert.deepEqual(normalizeClassroomResources(' Proyector, pizarra, , TV '), ['Proyector', 'pizarra', 'TV'])
  assert.equal(optionalPositiveInteger(''), null)
  assert.equal(optionalPositiveInteger('30'), 30)
  assert.deepEqual(
    availabilityPayload('CI-2', 'I/2027', { weekday: 'friday', start_time: '08:00', end_time: '10:00' }),
    { teacher_ci: 'CI-2', academic_period: 'I/2027', weekday: 'friday', start_time: '08:00', end_time: '10:00' },
  )
})

test('handles conditional classroom capacity without inventing values', () => {
  assert.match(types, /capacity: number \| null/)
  assert.match(page, /item\.capacity === null \? '' : String\(item\.capacity\)/)
  assert.match(page, /capacity: form\.capacity \? Number\(form\.capacity\) : null/)
  assert.match(page, /item\.capacity \?\? 'No aplica'/)
  assert.match(page, /form\.classroom_type === 'classroom' \|\| form\.classroom_type === 'laboratory'/)
})

test('keeps forms labeled and exposes field-linked non-toast errors', () => {
  assert.match(page, /<Label htmlFor=/)
  assert.match(page, /aria-invalid=/)
  assert.match(page, /aria-describedby=/)
  assert.match(page, /role="alert"/)
  assert.match(page, /aria-live="polite"/)
  assert.match(page, /role="status"/)
  assert.match(page, /query\.isError/)
  assert.match(page, /teachers\.isError/)
  assert.match(page, /availability\.isError/)
  assert.match(page, /Reintentar/)
  assert.doesNotMatch(page, /toast\s*\(/)
})

test('surfaces overlap failures and preserves availability contract fields', () => {
  for (const field of ['teacher_ci', 'academic_period', 'weekday', 'start_time', 'end_time']) {
    assert.match(`${page}\n${state}`, new RegExp(field))
  }
  assert.match(page, /setError\(errorMessage\(caught\)\)/)
  assert.match(page, /availability-error/)
  assert.match(page, /<TeacherCombobox/) // one searchable, paginated teacher control (its search box is labelled «Buscar docente»)
  assert.match(page, /teacherPage/)
})

// intensive-subject-limits S3/S4: the subject category and the picker of the «open course» dialog.

test('category: the select offers Sin clasificar, Troncal and Complementaria and maps to the API value', () => {
  assert.deepEqual(CATEGORY_OPTIONS.map((option) => option.label), ['Sin clasificar', 'Troncal', 'Complementaria'])
  assert.equal(CATEGORY_OPTIONS[0].value, UNCLASSIFIED)
  assert.deepEqual(['troncal', 'complementaria', UNCLASSIFIED, '', undefined, 'otra'].map(categoryFromForm),
    ['troncal', 'complementaria', null, null, null, null])
  assert.deepEqual(['troncal', 'complementaria', null, undefined].map(categoryToForm), ['troncal', 'complementaria', UNCLASSIFIED, UNCLASSIFIED])
  assert.deepEqual(['troncal', 'complementaria', null].map(categoryLabel), ['Troncal', 'Complementaria', 'Sin clasificar'])
})

test('category: the subject catalog edits it and the payload keeps a clear choice as null', () => {
  assert.match(page, /name: 'category', label: 'Categoría', type: 'select'/)
  assert.match(page, /category: categoryFromForm\(form\.category\)/)
  assert.match(page, /category: categoryToForm\(item\.category\)/)
  assert.match(page, /headers: \['Código', 'Nombre', 'Categoría', 'Horas teóricas', 'Horas prácticas'\]/)
  assert.match(page, /<CategoryBadge key="category" category=\{item\.category\} \/>/)
  assert.match(types, /category: SubjectCategory \| null/)
})

test('category: the course picker shows each category and blocks unclassified subjects with a hint', () => {
  assert.deepEqual(pickerSubject('LIN 0130', 'Inglés Técnico I', 'complementaria'),
    { value: 'LIN 0130', label: 'LIN 0130 · Inglés Técnico I — Complementaria', disabled: false })
  assert.deepEqual(pickerSubject('MRF 0100', 'Anatomía Humana I', 'troncal'),
    { value: 'MRF 0100', label: 'MRF 0100 · Anatomía Humana I — Troncal', disabled: false })
  assert.deepEqual(pickerSubject('EXT 1', 'Fuera', null),
    { value: 'EXT 1', label: 'EXT 1 · Fuera — Sin clasificar (no se puede abrir)', disabled: true })
  const categories = new Map([['LIN 0130', 'complementaria'], ['EXT 1', null]])
  assert.equal(unclassifiedProblem('LIN 0130', categories), null)
  assert.equal(unclassifiedProblem('', categories), null)
  assert.equal(unclassifiedProblem('NUEVA 1', categories), null, 'a subject the catalog does not list is left to the server')
  assert.match(unclassifiedProblem('EXT 1', categories) ?? '', /EXT 1 no tiene categoría.*Gestión académica/)
  const dialog = read('src/components/intensive/CourseDialog.tsx')
  assert.match(dialog, /useAcademicCollection\('subjects'\)/)
  assert.match(dialog, /disabled=\{item\.disabled\}/)
  assert.match(dialog, /CLASSIFY_HINT/)
  assert.match(dialog, /unclassifiedProblem\(form\.subject_code, categories\)/)
})

// Practice attendance state tests ride on this wired script until package.json gets its own test:* entry.
import './check-practice-attendance.mjs'

const usage = (overrides = {}) => ({ published_blocks: 0, draft_blocks: 0, active_offerings: 0, active_groups: 0, ...overrides })

test('usage request targets the usage endpoint of the record and only runs with one selected', () => {
  assert.deepEqual(catalogUsageRequest('groups', 7), {
    queryKey: ['academic-management', 'groups', 7, 'usage'],
    url: '/admin/academic-management/groups/7/usage',
    enabled: true,
  })
  assert.equal(catalogUsageRequest('groups', null).enabled, false)
})

test('usage text names what the record is used by, with the right plural', () => {
  assert.equal(catalogUsageText(usage({ published_blocks: 4 })), '4 bloques publicados')
  assert.equal(catalogUsageText(usage({ published_blocks: 1, draft_blocks: 2 })), '1 bloque publicado y 2 bloques en borradores')
  assert.equal(catalogUsageText(usage({ draft_blocks: 1, active_offerings: 3, active_groups: 1 })), '1 bloque en borradores, 3 ofertas activas y 1 grupo activo')
  assert.equal(catalogUsageText(usage()), 'sin uso en horarios ni dependientes activos')
})

test('deactivation summary names the record and its use and is destructive', () => {
  const summary = deactivationSummary({ resource: 'groups', label: 'M-01', usage: usage({ published_blocks: 4 }) })
  assert.equal(summary.title, 'Desactivar grupo')
  assert.equal(summary.confirmLabel, 'Desactivar')
  assert.equal(summary.tone, 'destructive')
  assert.deepEqual(summary.rows, [{ label: 'Grupo', value: 'M-01' }, { label: 'Uso', value: '4 bloques publicados' }])
  assert.match(summary.warning, /M-01 tiene 4 bloques publicados/)
  assert.match(summary.consequence, /Reactivar/)
})

test('deactivation summary of an unused record has no warning, and a loading or failed usage says so', () => {
  const unused = deactivationSummary({ resource: 'classrooms', label: 'A-101', usage: usage() })
  assert.equal(unused.warning, null)
  assert.equal(unused.rows[1].value, 'sin uso en horarios ni dependientes activos')
  assert.equal(deactivationSummary({ resource: 'classrooms', label: 'A-101', usage: undefined, usageState: 'loading' }).rows[1].value, 'Consultando uso…')
  const failed = deactivationSummary({ resource: 'classrooms', label: 'A-101', usage: undefined, usageState: 'error' })
  assert.equal(failed.rows[1].value, 'No se pudo consultar el uso')
  assert.match(failed.warning, /No se pudo consultar/)
})

test('availability blocks have no usage row', () => {
  const summary = deactivationSummary({ resource: 'availability', label: 'Lunes 08:00–10:00' })
  assert.equal(summary.title, 'Desactivar bloque de disponibilidad')
  assert.deepEqual(summary.rows, [{ label: 'Bloque', value: 'Lunes 08:00–10:00' }])
  assert.equal(summary.warning, null)
})

test('the catalog page asks before deactivating and offers Reactivar on inactive rows', () => {
  assert.match(page, /ConfirmAlertDialog/)
  assert.match(page, /deactivationSummary/)
  assert.match(page, /Reactivar/)
  assert.doesNotMatch(page, /onClick=\{\(\) => void handleDeactivate\(item\)\}/)
  assert.match(hooks, /useReactivateAcademicResource/)
  assert.match(hooks, /\/reactivate/)
  assert.doesNotMatch(page, /\bconfirm\(/)
})
