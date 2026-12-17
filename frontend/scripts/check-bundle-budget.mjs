import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test, { after, before } from 'node:test'
import { gzipSync } from 'node:zlib'

import { build } from 'vite'

// S2: every portal loads on demand. The student portal is the one opened on phones over mobile data, so the JS it
// needs to start (entry + the chunks its first route imports) has a hard gzip budget.
// A production build goes to a temp directory, so this runs without `npm run build` and never touches dist/.
//
// "Initial JS" is what the browser must download before the route renders: the entry, the route's lazy page chunks and
// everything they import statically. Chunks that only load afterwards (dynamic imports run on interaction or on idle,
// such as the motion features of LazyMotion) are not initial and are listed apart.

export const STUDENT_BUDGET_BYTES = 250_000

const root = resolve(import.meta.dirname, '..')
const ENTRY = 'index.html'
const STUDENT_ROOT = 'src/i18n/student/StudentLanguageProvider.tsx'
/** Page chunks each student route opens with, on top of the entry and the student root. */
const STUDENT_ROUTES = {
  '/estudiante/login': ['src/pages/student/StudentLoginPage.tsx'],
  '/estudiante': ['src/pages/student/StudentPortalLayout.tsx', 'src/pages/student/StudentHomePage.tsx'],
}
/** Other areas: none of their code may be part of what the student portal or the entry needs. */
const OTHER_AREAS = [
  'src/components/layout/Layout.tsx',
  'src/pages/DashboardPage.tsx',
  'src/pages/PlanillaPage.tsx',
  'src/pages/ReportsPage.tsx',
  'src/pages/SchedulePlannerPage.tsx',
  'src/pages/DocenteHomePage.tsx',
  'src/pages/BillingPage.tsx',
]

let outDir
let manifest

before(async () => {
  outDir = mkdtempSync(join(tmpdir(), 'bundle-budget-'))
  await build({
    root,
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true, manifest: true, reportCompressedSize: false },
  })
  manifest = JSON.parse(readFileSync(join(outDir, '.vite', 'manifest.json'), 'utf8'))
})

after(() => {
  if (outDir) rmSync(outDir, { recursive: true, force: true })
})

const chunkOf = (key) => {
  const chunk = manifest[key]
  assert.ok(chunk, `${key} is not in the build manifest (renamed or no longer a chunk root?)`)
  return chunk
}

/** Keys of `keys` and of everything they import statically, transitively. */
function staticClosure(keys) {
  const seen = new Set()
  const visit = (key) => {
    if (seen.has(key)) return
    seen.add(key)
    for (const imported of chunkOf(key).imports ?? []) visit(imported)
  }
  keys.forEach(visit)
  return seen
}

const gzipBytes = (key) => gzipSync(readFileSync(join(outDir, chunkOf(key).file)), { level: 9 }).length
const totalBytes = (keys) => [...keys].reduce((sum, key) => sum + gzipBytes(key), 0)
const kilobytes = (bytes) => `${(bytes / 1000).toFixed(1)} kB`

const routeKeys = (route) => staticClosure([ENTRY, STUDENT_ROOT, ...STUDENT_ROUTES[route]])

for (const route of Object.keys(STUDENT_ROUTES)) {
  test(`S2: the student portal starts ${route} with at most ${kilobytes(STUDENT_BUDGET_BYTES)} of gzipped JS`, () => {
    const keys = routeKeys(route)
    const total = totalBytes(keys)
    const biggest = [...keys]
      .map((key) => [key, gzipBytes(key)])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, size]) => `${key} ${kilobytes(size)}`)
    console.log(`${route}: ${keys.size} chunks, ${kilobytes(total)} gzip (budget ${kilobytes(STUDENT_BUDGET_BYTES)}); largest: ${biggest.join('; ')}`)
    assert.ok(total <= STUDENT_BUDGET_BYTES, `${route} needs ${kilobytes(total)} gzip, budget ${kilobytes(STUDENT_BUDGET_BYTES)}`)
  })
}

test('S2: the entry and the student portal never pull in the staff or teacher areas', () => {
  const needed = new Set([...Object.keys(STUDENT_ROUTES).flatMap((route) => [...routeKeys(route)])])
  for (const area of OTHER_AREAS) {
    assert.ok(manifest[area], `${area} is its own chunk root`)
    assert.ok(!needed.has(area), `${area} is imported statically by the entry or the student portal`)
  }
})

test('S2: the charts library stays out of the entry and the student portal', () => {
  const needed = new Set([...Object.keys(STUDENT_ROUTES).flatMap((route) => [...routeKeys(route)])])
  for (const key of needed) {
    const { file } = chunkOf(key)
    // recharts names its chart internals in the bundle even minified.
    assert.doesNotMatch(readFileSync(join(outDir, file), 'utf8'), /recharts-wrapper|ResponsiveContainer/, `${file} contains recharts`)
  }
})

test('S2: every route page is a lazy chunk of the entry, not part of it', () => {
  const entry = chunkOf(ENTRY)
  const lazyPages = (entry.dynamicImports ?? []).filter((key) => key.startsWith('src/pages/'))
  assert.ok(lazyPages.length >= 40, `expected the routes to be dynamic imports of the entry, got ${lazyPages.length}`)
  const eagerPages = (entry.imports ?? []).filter((key) => key.startsWith('src/pages/'))
  assert.deepEqual(eagerPages, [])
})
