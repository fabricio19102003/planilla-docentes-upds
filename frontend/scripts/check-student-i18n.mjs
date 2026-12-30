// Student portal i18n: dictionaries stay in sync, neutral Spanish (no voseo), no hard-coded UI text, language switch, Accept-Language.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'

import {
  HTML_LANG,
  STUDENT_LANG_KEY,
  interpolate,
  isDictionaryLoaded,
  loadStudentDictionary,
  makeTranslator,
  plural,
  readStudentLang,
  translate,
  writeStudentLang,
} from '../src/i18n/student/core.ts'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

const root = new URL('..', import.meta.url).pathname
const read = (path) => readFileSync(join(root, path), 'utf8')

// pt-BR is a lazy dictionary in the app (its own chunk); the checks below that read it load it up front.
await loadStudentDictionary('pt-BR')

test('every Spanish key exists in Portuguese and the other way round', () => {
  const spanish = Object.keys(es)
  const portuguese = Object.keys(ptBR)
  assert.deepEqual(spanish.filter((key) => !(key in ptBR)), [], 'missing in pt-BR')
  assert.deepEqual(portuguese.filter((key) => !(key in es)), [], 'missing in es')
  assert.ok(spanish.length > 200)
})

test('no dictionary value is empty and both languages use the same {placeholders}', () => {
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',')
  for (const key of Object.keys(es)) {
    assert.ok(es[key].trim() !== '' && ptBR[key].trim() !== '', `${key} is empty`)
    assert.equal(placeholders(ptBR[key]), placeholders(es[key]), `${key} placeholders differ`)
  }
})

// Final stressed vowel of voseo imperatives (elegí, tocá, revisá, volvé) and of the -ás/-és/-ís present forms (tenés, podés).
const VOSEO_EXPLICIT = new Set((
  'tenés podés elegí tocá subí revisá acercate querés sabés hacé mirá recordá completá ingresá descargá volvé esperá corregí reenviá anulá cerrá guardá mandá pagá presentá '
  + 'entrá usá pedí intentá repetí repetila corregila fijate dejá escribí seleccioná confirmá abrí contactá consultá cargá probá buscá verificá cambiá creá aguardá vení andá salí decí ponete tomá empezá seguí enviá adjuntá arrastrá soltá reemplazá '
  + 'soltalo arrastrá vos'
).split(' '))
// Tú forms and ordinary words that also end in a stressed vowel + s, or in -rá (future tense).
const STRESSED_OK = new Set([
  'está', 'estás', 'esté', 'será', 'sí', 'aquí', 'allí', 'así', 'ahí', 'qué', 'café', 'sé', 'té', 'dé', 'además', 'más', 'después', 'también',
  'quizás', 'atrás', 'detrás', 'jamás', 'través', 'interés', 'inglés', 'país', 'allá', 'acá', 'mamá', 'papá', 'menú', 'según', 'cuál', 'cómo', 'dónde', 'quién',
])

test('Spanish is neutral: «tú» forms, no voseo anywhere', () => {
  const found = []
  for (const [key, value] of Object.entries(es)) {
    for (const word of value.normalize('NFC').match(/\p{L}+/gu) ?? []) {
      const lower = word.toLowerCase()
      const voseo = VOSEO_EXPLICIT.has(lower) || (/[áéí]s?$/.test(lower) && !STRESSED_OK.has(lower) && !/rás?$/.test(lower))
      if (voseo) found.push(`${key}: «${word}» in ${value}`)
    }
  }
  assert.deepEqual(found, [])
})

test('the neutral Spanish uses the «tú» forms the portal promises', () => {
  const all = Object.values(es).join(' ')
  for (const word of ['elige', 'tienes', 'puedes', 'toca', 'revisa']) assert.match(all, new RegExp(`\\b${word}\\b`, 'i'), word)
})

test('interpolation, plural and fallback are pure and testable without React', () => {
  assert.equal(interpolate('Hola {name}, {n}', { name: 'Ana', n: 3 }), 'Hola Ana, 3')
  assert.equal(interpolate('Sin {falta}', { otro: 1 }), 'Sin {falta}')
  assert.equal(interpolate('Sin params'), 'Sin params')
  const t = makeTranslator('pt-BR')
  assert.equal(t('lang.label'), ptBR['lang.label'])
  assert.equal(translate('es', 'lang.label'), es['lang.label'])
  assert.equal(plural(makeTranslator('es'), 1, 'history.subjects.one', 'history.subjects.other'), '1 materia')
  assert.equal(plural(makeTranslator('pt-BR'), 2, 'history.subjects.one', 'history.subjects.other'), '2 disciplinas')
  assert.deepEqual(HTML_LANG, { es: 'es', 'pt-BR': 'pt-BR' })
})

test('the language persists under sipad.student.lang and survives a blocked storage', () => {
  assert.equal(STUDENT_LANG_KEY, 'sipad.student.lang')
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) }
  assert.equal(readStudentLang(storage), 'es')
  writeStudentLang('pt-BR', storage)
  assert.equal(store.get('sipad.student.lang'), 'pt-BR')
  assert.equal(readStudentLang(storage), 'pt-BR')
  store.set('sipad.student.lang', 'fr')
  assert.equal(readStudentLang(storage), 'es')
  const blocked = { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } }
  assert.equal(readStudentLang(blocked), 'es')
  assert.doesNotThrow(() => writeStudentLang('pt-BR', blocked))
})

test('the student API client sends Accept-Language from the persisted language', () => {
  const client = read('src/api/studentClient.ts')
  assert.match(client, /Accept-Language/)
  assert.match(client, /readStudentLang\(\)/)
})

test('the language switch renders both flags with labels, on the shell and on the change-password page', () => {
  const switcher = read('src/components/student/LanguageSwitch.tsx')
  assert.match(switcher, /role="radiogroup"/)
  assert.match(switcher, /aria-label=\{t\('lang\.label'\)\}/)
  assert.match(switcher, /<SpainFlag/)
  assert.match(switcher, /<BrazilFlag/)
  assert.match(switcher, /role="radio"/)
  assert.match(switcher, /aria-checked/)
  assert.match(read('src/styles/student/language.css'), /\.sp-lang-opt:focus-visible/)
  assert.match(switcher, /lang\.flag\.es/)
  assert.match(switcher, /lang\.flag\.pt/)
  const flags = read('src/components/student/flags.tsx')
  // Spain: red, yellow (double), red bands in 1:2:1.
  assert.match(flags, /height="5"[\s\S]*height="10"[\s\S]*height="5"/)
  assert.match(flags, /<polygon/)
  assert.match(flags, /<circle/)
  assert.equal(es['lang.label'], 'Idioma')
  assert.equal(ptBR['lang.label'], 'Idioma do portal')
  assert.ok(es['lang.flag.es'] && es['lang.flag.pt'] && ptBR['lang.flag.es'] && ptBR['lang.flag.pt'])
  assert.match(read('src/pages/student/StudentPortalLayout.tsx'), /<LanguageSwitch/)
  assert.match(read('src/pages/student/StudentChangePasswordPage.tsx'), /<LanguageSwitch/)
  assert.match(read('src/App.tsx'), /StudentLanguageRoot/)
})

// login-redesign L2: the login has its own switch, two flags that are pressed or not.
test('the student login switches language with the flags of Bolivia and Brazil', () => {
  assert.match(read('src/pages/student/StudentLoginPage.tsx'), /<LoginLanguageSwitch/)
  const switcher = read('src/components/student/LoginLanguageSwitch.tsx')
  assert.match(switcher, /role="group" aria-label=\{t\('lang\.label'\)\}/)
  assert.match(switcher, /Flag: BoliviaFlag, flag: 'lang\.flag\.bo'/)
  assert.match(switcher, /Flag: BrazilFlag, flag: 'lang\.flag\.pt'/)
  assert.match(switcher, /aria-label=\{name\} title=\{name\} aria-pressed=\{lang === value\}/)
  assert.equal(es['lang.es'], 'Español')
  assert.equal(es['lang.pt'], 'Português')
  assert.ok(es['lang.flag.bo'] && ptBR['lang.flag.bo'])
  assert.match(read('src/styles/login.css'), /\.login-lang button\[aria-pressed='true'\] \{ border-color: var\(--login-navy\)/)
})

// --- Heuristic scan: no hard-coded Spanish UI text left in the student scope -----------------------------------------

const SCOPE_DIRS = ['src/pages/student', 'src/components/student']
const SCOPE_FILES = [
  'src/lib/studentPortalState.ts', 'src/lib/studentHomeState.ts', 'src/lib/studentHistorySummary.ts',
  'src/lib/studentReceipt.ts', 'src/lib/migrationSubmissions.ts',
]
// Student-facing strings of helpers shared with the staff screens stay Spanish there; they are listed here on purpose.
const ALLOW = new Set([
  'UPDS', 'UPDS COBIJA', 'Bs', 'PDF', 'JPG', 'PNG', 'WebP', 'es-BO', 'MERCOSUR', 'B', 'KB', 'MB', 'min', 'h',
])
const ATTRS = 'aria-label|aria-description|aria-valuetext|title|alt|placeholder|label|content|description|eyebrow|hint|caption|text|subtitle|lead|heading'
const SPANISH_WORDS = /\b(tu|tus|para|sin|una|que|con|los|las|del|por|mi|mis|ver|hay|ya|aún|cargando|inicio|historial|horario|nota|notas|materia|materias|semestre|rematrícula|rematricula|estado|archivo|subir|enviar|cerrar|volver|guardar|cancelar|todavía|registro|elige|toca|abierta|cerrada|solicitud|pago|pagos|cuota|cuotas|grupo|grupos|aprobado|rechazado|revisión|documento|migratorio|contraseña|clave|salir|ingresar|portal|estudiante)\b/i
const SPANISH_CHARS = /[áéíóúñ¿¡«»ÁÉÍÓÚÑ]/

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) return walk(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
}

/** Regions between `// i18n-staff-start` and `// i18n-staff-end` hold staff-facing Spanish that must stay as it is. */
function stripStaff(source) {
  return source.replace(/\/\/ i18n-staff-start[\s\S]*?\/\/ i18n-staff-end/g, '')
}

function stripComments(source) {
  return stripStaff(source)
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1')
    .replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]/gm, (match) => match.replace(/[^\n]/g, ' '))
}

function looksSpanish(text) {
  const clean = text.replace(/\$\{[^}]*\}/g, ' ').replace(/\{\w+\}/g, ' ').trim()
  if (clean === '' || ALLOW.has(clean)) return false
  return SPANISH_CHARS.test(clean) || (/\s/.test(clean) && SPANISH_WORDS.test(clean))
}

function hardCoded(source) {
  const code = stripComments(source)
  const hits = []
  for (const match of code.matchAll(/'([^'\n\\]*(?:\\.[^'\n\\]*)*)'|"([^"\n\\]*(?:\\.[^"\n\\]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g)) {
    const text = match[1] ?? match[2] ?? match[3] ?? ''
    if (looksSpanish(text)) hits.push(text.trim())
  }
  // JSX text right after a tag, and plain word attributes (label="Inicio").
  for (const match of code.matchAll(/(?:<\/?[A-Za-z][^<>]*?>|\/>)([^<>{}=;]+)(?=<)/g)) {
    const text = match[1].replace(/\s+/g, ' ').trim()
    // Code that merely sits between a `>` and a `<` (ternaries, type members, generics) is not JSX text.
    if (/[&|]|^[:,?)]|\?$|^[\w.?]+: \w+$/.test(text)) continue
    if (/\p{L}{2,}/u.test(text) && !text.includes('(') && !ALLOW.has(text)) hits.push(text)
  }
  for (const match of code.matchAll(new RegExp(`\\s(?:${ATTRS})="([^"]*\\p{L}{2,}[^"]*)"`, 'gu'))) {
    if (!ALLOW.has(match[1].trim())) hits.push(match[1].trim())
  }
  return [...new Set(hits)]
}

test('no hard-coded Spanish UI text is left in the student portal sources', () => {
  const files = [...SCOPE_DIRS.flatMap(walk), ...SCOPE_FILES]
  assert.ok(files.length > 60)
  const offenders = files
    .map((file) => ({ file: relative('.', file), hits: hardCoded(read(file)) }))
    .filter(({ hits }) => hits.length > 0)
    .map(({ file, hits }) => `${file}: ${hits.slice(0, 6).map((hit) => `«${hit}»`).join(' ')}`)
  assert.deepEqual(offenders, [])
})

// ---- student-ux-pass S6 (H18, H20, H22): logo, Portuguese labels of codes, contrast. ----

import { scholarshipName, shiftName, shiftTurno } from '../src/components/student/student-labels.ts'

test('the portal logo reads «Portal del estudiante» in both languages', () => {
  assert.equal(es['logo.subtitle'], 'Portal del estudiante')
  assert.equal(ptBR['logo.subtitle'], 'Portal do estudante')
})

test('scholarship categories are translated from their codes, not shown as stored Spanish', () => {
  const pt = makeTranslator('pt-BR')
  assert.equal(scholarshipName('sin_beca'), 'Sin beca')
  assert.equal(scholarshipName('desafio'), 'Beca Desafío')
  assert.equal(scholarshipName('fundador'), 'Beca Fundador')
  assert.equal(scholarshipName('sin_beca', pt), 'Sem bolsa')
  assert.equal(scholarshipName('desafio', pt), 'Bolsa Desafio')
  assert.equal(scholarshipName('fundador', pt), 'Bolsa Fundador')
  // «EXTRA» reads the same in both languages («Turno EXTRA»): the code stays.
  assert.equal(shiftName('EXTRA', pt), 'EXTRA')
  assert.equal(shiftTurno('EXTRA', pt), 'Turno EXTRA')
  const home = read('src/pages/student/StudentHomePage.tsx') + read('src/components/student/home/StatsStrip.tsx')
  assert.doesNotMatch(home, /scholarship\.label/, 'Home shows the translated category, not the stored label')
})

test('the selected language reads dark ink on the white pill in both themes (WCAG AA)', () => {
  const css = read('src/styles/student/language.css')
  const selected = css.slice(css.indexOf(".sp-lang-opt[aria-checked='true']"))
  assert.match(selected.slice(0, selected.indexOf('}')), /color:\s*var\(--brand-surface\)/, 'in dark mode --brand is a light tint; --brand-surface stays dark')
})

/** WCAG contrast ratio of two #rrggbb colors. */
function contrast(a, b) {
  const luminance = (hex) => [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0)
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

test('the login error is strong text on the alert, not muted grey on pink (WCAG AA)', () => {
  const login = read('src/pages/student/StudentLoginPage.tsx')
  assert.match(login, /<LoginNotice id="student-login-error" kind="error">/)
  const css = read('src/styles/login.css')
  assert.match(css, /\.login-notice\[data-tone='error'\] \{ background: var\(--login-bad-bg\); color: var\(--login-bad\); \}/)
  const token = (name) => css.match(new RegExp(`--login-${name}: (#[0-9a-f]{6});`))[1]
  assert.ok(contrast(token('bad'), token('bad-bg')) >= 4.5)
})

test('pt-BR is not bundled with the entry: core loads its dictionary on demand and falls back to Spanish until then', async () => {
  assert.doesNotMatch(read('src/i18n/student/core.ts'), /^import[^\n]*pt-BR/m, 'core imports pt-BR only dynamically')
  assert.match(read('src/i18n/student/core.ts'), /import\('\.\/pt-BR\.ts'\)/)
  const fresh = await import('../src/i18n/student/core.ts?lazy-dictionary')
  assert.equal(fresh.isDictionaryLoaded('es'), true, 'Spanish ships with the entry')
  assert.equal(fresh.isDictionaryLoaded('pt-BR'), false)
  assert.equal(fresh.translate('pt-BR', 'lang.label'), es['lang.label'], 'Spanish while the dictionary is not in')
  await fresh.loadStudentDictionary('pt-BR')
  await fresh.loadStudentDictionary('pt-BR')
  assert.equal(fresh.isDictionaryLoaded('pt-BR'), true)
  assert.equal(fresh.translate('pt-BR', 'lang.label'), ptBR['lang.label'])
  assert.equal(fresh.translate('es', 'lang.label'), es['lang.label'])
})

test('the language provider waits for the dictionary: a stored pt-BR shows the loading visual, a switch keeps the screen until it is in', () => {
  const provider = read('src/i18n/student/StudentLanguageProvider.tsx')
  assert.match(provider, /isDictionaryLoaded\(lang\)/)
  assert.match(provider, /if \(!ready\) return <RouteFallback \/>/)
  assert.match(provider, /void loadStudentDictionary\(next\)\.then\(\(\) => \{\s*setLangState\(next\)/)
})
