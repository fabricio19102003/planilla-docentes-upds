import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'

import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

// UPDS Cobija S1/S2: the product is «UPDS Cobija» everywhere a person can read it; the internal names keep «sipad».

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const NAME = 'UPDS Cobija'
const SUBTITLE = 'Sistema académico y administrativo de la sede Cobija'
const RETIRED = [/SIPAD/i, /Sistema Integrado de Pago Docente/i, /Sistema de Pago/i, /UPDS Planilla/i]

// S2: the identifiers that keep the old name on purpose (storage keys, SW cache prefix, push tag, element ids, domain).
const INTERNAL = [
  /sipad-theme/g, /sipad\.student\.lang/g, /sipad\.push\./g, /sipad\.student\.reenrollment\.choice/g, /sipad\.exams\.sent/g, /sipad-chunk-reload/g,
  /sipad-\$\{/g, /sipad-launch[\w-]*/g, /sipad-(shell|runtime)-/g, /'sipad-'/g, /sipad\.upds-cobija\.cloud/g,
]

/** Source text with comments and the S2 internal identifiers removed: what is left may reach a screen. */
function visibleText(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/<!--[\s\S]*?-->/g, '')
  return INTERNAL.reduce((text, pattern) => text.replace(pattern, ''), withoutComments)
}

function walk(dir) {
  return readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) return walk(path)
    return /\.(ts|tsx|css)$/.test(name) ? [path] : []
  })
}

test('no user-visible «SIPAD», «Sistema Integrado de Pago Docente», «Sistema de Pago» or «UPDS Planilla» is left in src', () => {
  const offenders = []
  for (const path of walk('src')) {
    const text = visibleText(read(path))
    text.split('\n').forEach((line, index) => {
      if (RETIRED.some((pattern) => pattern.test(line))) offenders.push(`${path}:${index + 1}: ${line.trim().slice(0, 100)}`)
    })
  }
  assert.deepEqual(offenders, [])
})

test('the installed-app surfaces say «UPDS Cobija»: manifest, index, offline page and service worker', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'))
  assert.equal(manifest.name, NAME)
  assert.equal(manifest.short_name, NAME)
  assert.match(manifest.description, new RegExp(SUBTITLE))

  const html = read('index.html')
  assert.match(html, new RegExp(`<title>${NAME}</title>`))
  assert.match(html, new RegExp(`<meta name="apple-mobile-web-app-title" content="${NAME}"`))
  assert.match(html, new RegExp(`aria-label="Cargando ${NAME}"`))
  assert.match(html, new RegExp(`<p class="sipad-launch-brand">${NAME}</p>`))
  assert.match(html, new RegExp(`<p class="sipad-launch-subtitle">${SUBTITLE}</p>`))

  const offline = read('public/offline.html')
  assert.match(offline, new RegExp(`<title>Sin conexión — ${NAME}</title>`))
  assert.match(offline, new RegExp(`<p class="subtitle">${NAME}</p>`))
  assert.match(offline, new RegExp(`No pudimos conectar con ${NAME}\\.`))

  assert.match(read('public/sw.js'), new RegExp(`const generic = \\{ title: '${NAME}'`))

  for (const [name, source] of [['manifest', read('public/manifest.webmanifest')], ['index.html', html], ['offline.html', offline], ['sw.js', read('public/sw.js')]]) {
    const text = visibleText(source)
    for (const pattern of RETIRED) assert.doesNotMatch(text, pattern, `${name} still names the system with ${pattern}`)
  }
})

test('S2: the internal names stay: storage keys, SW cache prefixes, element ids and the push tag', () => {
  assert.match(read('src/lib/theme.ts'), /'sipad-theme'/)
  assert.match(read('src/i18n/student/core.ts'), /'sipad\.student\.lang'/)
  assert.match(read('src/lib/pushSubscription.ts'), /`sipad\.push\.\$\{portal\}`/)
  assert.match(read('src/lib/reenrollmentChoice.ts'), /'sipad\.student\.reenrollment\.choice'/)
  assert.match(read('src/lib/registerServiceWorker.ts'), /'sipad-chunk-reload'/)
  assert.match(read('src/lib/pushNotifications.ts'), /`sipad-\$\{payload\.notification_id\}`/)
  const sw = read('public/sw.js')
  assert.match(sw, /const CACHE_PREFIX = 'sipad-'/)
  assert.match(sw, /`sipad-shell-\$\{BUILD_ID\}`/)
  assert.match(read('index.html'), /id="sipad-launch"/)
})

test('the staff login, the sidebar brand and the dashboard title say «UPDS Cobija»', () => {
  // login-redesign L1: the name is the wordmark both logins share, and the large sentence says what the system is.
  assert.match(read('src/pages/LoginPage.tsx'), /<LoginLayout\b/)
  assert.match(read('src/components/login/LoginLayout.tsx'), /<span>UPDS<\/span> <span[^>]*>Cobija<\/span>/)
  assert.match(read('src/pages/LoginPage.tsx'), /headline: 'Sistema académico y administrativo'/)
  assert.match(read('src/pages/LoginPage.tsx'), /text: 'Sede Cobija'/)

  const sidebar = read('src/components/layout/Sidebar.tsx')
  assert.match(sidebar, /<img[^>]*src="\/icons\/icon-192\.png"/, 'the UPDS isologo replaces the letter «S»')
  assert.doesNotMatch(sidebar, /font-black[^"]*"[^>]*>\s*S\s*</, 'no letter badge')
  assert.match(sidebar, new RegExp(`>\\s*${NAME}\\s*<`))

  assert.match(read('src/pages/DashboardPage.tsx'), new RegExp(`title="Panel de Administración — ${NAME}"`))
  assert.match(read('src/lib/navigation.ts'), new RegExp(`FALLBACK_TITLE = '${NAME}'`))
})

test('the student portal copy names UPDS Cobija in Spanish and Portuguese', () => {
  for (const dict of [es, ptBR]) {
    for (const key of ['money.estimate.note', 'receipt.header', 'verify.identity', 'push.ios', 'login.eyebrow']) {
      for (const pattern of RETIRED) assert.doesNotMatch(dict[key], pattern, key)
    }
  }
  assert.equal(es['verify.identity'], NAME)
  assert.equal(ptBR['verify.identity'], NAME)
  assert.equal(es['receipt.header'], SUBTITLE)
  assert.equal(ptBR['receipt.header'], 'Sistema acadêmico e administrativo da sede Cobija')
  assert.match(es['login.eyebrow'], new RegExp(`^${NAME} · `))
  assert.match(ptBR['login.eyebrow'], new RegExp(`^${NAME} · `))
  assert.match(es['push.ios'], new RegExp(`abre ${NAME} desde ahí`))
  assert.match(ptBR['push.ios'], /abra a UPDS Cobija por lá/)
  assert.match(es['money.estimate.note'], /^Estimación de UPDS Cobija según/)
  assert.match(ptBR['money.estimate.note'], /^Estimativa da UPDS Cobija segundo/)
})
