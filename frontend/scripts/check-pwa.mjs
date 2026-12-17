import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import vm from 'node:vm'

import {
  applyUpdate,
  clearServiceWorkerCaches,
  installChunkErrorRecovery,
  isChunkLoadError,
  isUpdateReady,
  registerServiceWorker,
  reloadOnce,
  subscribeToUpdate,
} from '../src/lib/registerServiceWorker.ts'
import { buildId, stampServiceWorker } from './stamp-sw.mjs'

// PWA: installable UPDS Cobija, app-shell service worker that never caches user data, update prompt, logout cleanup.

const root = resolve(import.meta.dirname, '..')
const repo = resolve(root, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const flush = () => new Promise((done) => setTimeout(done, 0))

function pngInfo(path) {
  const bytes = readFileSync(resolve(root, path))
  assert.equal(bytes.subarray(1, 4).toString('latin1'), 'PNG', `${path} is a PNG`)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] }
}

const publicPath = (src) => `public${src}`

// ---------------------------------------------------------------- S1 / S2 manifest and icons

const manifest = () => JSON.parse(read('public/manifest.webmanifest'))

test('S1: one manifest for the whole app at the root scope', () => {
  const m = manifest()
  assert.equal(m.name, 'UPDS Cobija')
  assert.equal(m.short_name, 'UPDS Cobija')
  assert.equal(m.start_url, '/')
  assert.equal(m.scope, '/')
  assert.equal(m.display, 'standalone')
  assert.equal(m.lang, 'es')
  assert.match(m.theme_color, /^#[0-9a-f]{6}$/i)
  assert.match(m.background_color, /^#[0-9a-f]{6}$/i)
})

test('S1/S2: manifest icons are 192, 512 and 512 maskable, and the files have exactly those pixel sizes', () => {
  const icons = manifest().icons
  const find = (sizes, purpose) => icons.find((icon) => icon.sizes === sizes && (icon.purpose ?? 'any') === purpose)
  for (const [sizes, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const icon = find(sizes, purpose)
    assert.ok(icon, `icon ${sizes} ${purpose}`)
    assert.equal(icon.type, 'image/png')
    const { width, height } = pngInfo(publicPath(icon.src))
    assert.equal(`${width}x${height}`, sizes, icon.src)
  }
  assert.notEqual(find('512x512', 'any').src, find('512x512', 'maskable').src)
})

test('S2: apple-touch-icon is 180x180 and opaque, the favicons are PNGs of their size', () => {
  const apple = pngInfo('public/icons/apple-touch-icon.png')
  assert.deepEqual([apple.width, apple.height], [180, 180])
  assert.ok(apple.colorType === 2 || apple.colorType === 0, 'no alpha channel: iOS paints transparency black')
  for (const size of [16, 32, 48]) {
    const { width, height } = pngInfo(`public/icons/favicon-${size}.png`)
    assert.deepEqual([width, height], [size, size])
  }
  assert.ok(existsSync(resolve(root, 'public/favicon.ico')))
})

test('S2: the maskable icon has no alpha so the OS mask never reveals transparency', () => {
  const { colorType } = pngInfo('public/icons/icon-512-maskable.png')
  assert.ok(colorType === 2 || colorType === 0)
})

// ---------------------------------------------------------------- S6 index.html

test('S6: index.html declares language, manifest, theme colours, Apple metas and the branded favicon', () => {
  const html = read('index.html')
  assert.match(html, /<html lang="es">/)
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/)
  assert.match(html, /<meta name="theme-color" content="#[0-9a-f]{6}" media="\(prefers-color-scheme: light\)"/i)
  assert.match(html, /<meta name="theme-color" content="#[0-9a-f]{6}" media="\(prefers-color-scheme: dark\)"/i)
  assert.match(html, /<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png"/)
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes"/)
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="UPDS Cobija"/)
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="[a-z-]+"/)
  assert.doesNotMatch(html, /favicon\.svg/, "Vite's default favicon is gone")
  assert.match(html, /<link rel="icon"[^>]*href="\/icons\/favicon-32\.png"/)
  assert.match(html, /<link rel="icon"[^>]*href="\/favicon\.ico"/)
})

// ---------------------------------------------------------------- S3 service worker, executed with fakes

const ORIGIN = 'https://sipad.test'

function createWorker() {
  const listeners = {}
  const stores = new Map()
  const fetchCalls = []
  const state = { online: true, skipWaiting: 0, claimed: 0 }
  const cacheApi = (name) => {
    if (!stores.has(name)) stores.set(name, new Map())
    const store = stores.get(name)
    return {
      match: async (request) => store.get(typeof request === 'string' ? new URL(request, ORIGIN).href : request.url)?.clone(),
      put: async (request, response) => void store.set(typeof request === 'string' ? new URL(request, ORIGIN).href : request.url, response),
      addAll: async (urls) => {
        for (const url of urls) store.set(new URL(url, ORIGIN).href, new Response(`precached ${url}`))
      },
    }
  }
  const caches = {
    open: async (name) => cacheApi(name),
    match: async (request, options) => {
      const href = typeof request === 'string' ? new URL(request, ORIGIN).href : request.url
      for (const [name, store] of stores) {
        if (options?.cacheName && options.cacheName !== name) continue
        if (store.has(href)) return store.get(href).clone()
      }
      return undefined
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  }
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type, handler) => void (listeners[type] = handler),
    skipWaiting: () => void (state.skipWaiting += 1),
    clients: { claim: async () => void (state.claimed += 1) },
  }
  const fetchFn = async (request) => {
    fetchCalls.push(typeof request === 'string' ? request : request.url)
    if (!state.online) throw new TypeError('Failed to fetch')
    return new Response('network body', { status: 200 })
  }
  vm.runInNewContext(read('public/sw.js'), { self, caches, fetch: fetchFn, URL, Response, Promise, console })

  const dispatch = async (type, event) => {
    const waits = []
    const full = { ...event, waitUntil: (promise) => void waits.push(promise) }
    let responded
    full.respondWith = (promise) => void (responded = promise)
    listeners[type]?.(full)
    await Promise.all(waits)
    return { responded: responded ? await responded : undefined, wasHandled: responded !== undefined }
  }
  const request = (path, init = {}) => ({
    url: path.startsWith('http') ? path : `${ORIGIN}${path}`,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'cors',
    headers: new Headers(init.headers ?? {}),
  })
  const fetchEvent = (path, init) => dispatch('fetch', { request: request(path, init) })
  const cachedUrls = () => [...stores.values()].flatMap((store) => [...store.keys()])
  return { listeners, stores, fetchCalls, state, dispatch, fetchEvent, cachedUrls }
}

const installed = async () => {
  const worker = createWorker()
  await worker.dispatch('install', {})
  return worker
}

test('S3: sw.js uses a versioned cache name', () => {
  assert.match(read('public/sw.js'), /const BUILD_ID = '__BUILD_ID__'/)
  assert.match(read('public/sw.js'), /sipad-shell-\$\{BUILD_ID\}/)
})

test('S3: install precaches the offline page, the manifest and the icons, and does not skip waiting', async () => {
  const worker = await installed()
  const urls = worker.cachedUrls().map((href) => new URL(href).pathname)
  for (const expected of ['/offline.html', '/offline-theme.js', '/offline-retry.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-512-maskable.png', '/icons/apple-touch-icon.png']) {
    assert.ok(urls.includes(expected), `${expected} precached`)
  }
  assert.equal(worker.state.skipWaiting, 0, 'no blind skipWaiting on install')
})

test('S3: the precache list names only files that exist in public/', () => {
  const source = read('public/sw.js')
  const list = source.match(/const PRECACHE_URLS = \[([\s\S]*?)\]/)[1]
  const paths = [...list.matchAll(/'(\/[^']+)'/g)].map((match) => match[1])
  assert.ok(paths.length >= 6)
  for (const path of paths) assert.ok(existsSync(resolve(root, `public${path}`)), path)
})

test('S3: the service worker never touches /api, /uploads, /health, /ready, other methods, other origins, Authorization or Range', async () => {
  const worker = await installed()
  const before = worker.cachedUrls().length
  const bypassed = [
    ['/api/teachers'],
    ['/api/student-portal/me'],
    ['/api'],
    ['/uploads/photos/a.png'],
    ['/health'],
    ['/ready'],
    ['/assets/app.js', { method: 'POST' }],
    ['/assets/app.js', { method: 'PUT' }],
    ['/portal', { method: 'DELETE', mode: 'navigate' }],
    ['https://other.test/assets/app.js'],
    ['/assets/app.js', { headers: { Authorization: 'Bearer secret' } }],
    ['/portal', { mode: 'navigate', headers: { authorization: 'Bearer secret' } }],
    ['/assets/video.mp4', { headers: { Range: 'bytes=0-1' } }],
    ['/api/auth/me', { mode: 'navigate' }],
    ['/uploads/doc.pdf', { mode: 'navigate' }],
  ]
  for (const [path, init] of bypassed) {
    const result = await worker.fetchEvent(path, init)
    assert.equal(result.wasHandled, false, `${init?.method ?? 'GET'} ${path} goes straight to the network`)
  }
  assert.deepEqual(worker.fetchCalls, [], 'the worker never fetched on their behalf')
  assert.equal(worker.cachedUrls().length, before, 'nothing was written to any cache')
})

test('S3: /assets/* are cache-first and cached at runtime', async () => {
  const worker = await installed()
  const first = await worker.fetchEvent('/assets/index-abc123.js')
  assert.equal(first.wasHandled, true)
  assert.equal(await first.responded.text(), 'network body')
  assert.deepEqual(worker.fetchCalls, [`${ORIGIN}/assets/index-abc123.js`])
  assert.ok(worker.cachedUrls().includes(`${ORIGIN}/assets/index-abc123.js`))

  const second = await worker.fetchEvent('/assets/index-abc123.js')
  assert.equal(await second.responded.text(), 'network body')
  assert.equal(worker.fetchCalls.length, 1, 'the second request came from the cache')
})

test('S3: a failed asset request is never cached', async () => {
  const worker = await installed()
  worker.state.online = false
  const failed = worker.fetchEvent('/assets/gone.js')
  await assert.rejects(failed)
  assert.ok(!worker.cachedUrls().includes(`${ORIGIN}/assets/gone.js`))
})

test('S3: navigations are network-first and are not cached; offline they show /offline.html', async () => {
  const worker = await installed()
  const online = await worker.fetchEvent('/portal', { mode: 'navigate' })
  assert.equal(await online.responded.text(), 'network body')
  assert.ok(!worker.cachedUrls().includes(`${ORIGIN}/portal`), 'the page itself is not cached')

  worker.state.online = false
  const offline = await worker.fetchEvent('/estudiante', { mode: 'navigate' })
  assert.equal(offline.wasHandled, true)
  assert.equal(await offline.responded.text(), 'precached /offline.html')
})

test('S3: precached shell files are served from the cache', async () => {
  const worker = await installed()
  const icon = await worker.fetchEvent('/icons/icon-192.png')
  assert.equal(await icon.responded.text(), 'precached /icons/icon-192.png')
  assert.deepEqual(worker.fetchCalls, [])
})

test('S3: other same-origin GETs are left to the network', async () => {
  const worker = await installed()
  assert.equal((await worker.fetchEvent('/favicon.ico')).wasHandled, false)
  assert.equal((await worker.fetchEvent('/some/data.json')).wasHandled, false)
})

test('S3: activate deletes old caches and keeps the current ones; no blind skipWaiting', async () => {
  const worker = await installed()
  await worker.stores.set('sipad-shell-older', new Map())
  await worker.stores.set('sipad-runtime-older', new Map())
  await worker.stores.set('someone-elses-cache', new Map())
  await worker.dispatch('activate', {})
  const names = [...worker.stores.keys()]
  assert.ok(!names.includes('sipad-shell-older'))
  assert.ok(!names.includes('sipad-runtime-older'))
  assert.ok(names.includes('someone-elses-cache'), 'foreign caches are not ours to delete')
  assert.ok(names.some((name) => name.startsWith('sipad-shell-__BUILD_ID__')))
  assert.equal(worker.state.skipWaiting, 0)
})

test('S4: the SKIP_WAITING message activates the waiting worker; other messages do not', async () => {
  const worker = await installed()
  await worker.dispatch('message', { data: { type: 'SOMETHING_ELSE' } })
  await worker.dispatch('message', { data: null })
  assert.equal(worker.state.skipWaiting, 0)
  await worker.dispatch('message', { data: { type: 'SKIP_WAITING' } })
  assert.equal(worker.state.skipWaiting, 1)
})

test('S5: the CLEAR_CACHES message drops the runtime caches and keeps the offline shell', async () => {
  const worker = await installed()
  await worker.fetchEvent('/assets/index-abc123.js')
  await worker.dispatch('message', { data: { type: 'CLEAR_CACHES' } })
  const urls = worker.cachedUrls()
  assert.ok(!urls.includes(`${ORIGIN}/assets/index-abc123.js`))
  assert.ok(urls.includes(`${ORIGIN}/offline.html`))
})

test('S3: the service worker source never names an API route to cache and never sets an Authorization header', () => {
  const source = read('public/sw.js')
  assert.match(source, /'\/api'/)
  assert.match(source, /'\/uploads'/)
  assert.match(source, /authorization/i)
  assert.doesNotMatch(source, /\.put\([^)]*api/i)
})

// ---------------------------------------------------------------- S3 offline page

test('S3: offline.html is self-contained, Spanish, branded, with retry and light/dark', () => {
  const html = read('public/offline.html')
  assert.match(html, /<html lang="es"/)
  assert.match(html, /Sin conexión/)
  assert.match(html, /Reintentar/)
  assert.match(html, /UPDS/)
  assert.match(html, /prefers-color-scheme: dark/)
  assert.match(html, /<meta name="viewport"/)
  // The CSP allows no inline script: its two scripts are same-origin files, and both are precached so they run offline.
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
  assert.deepEqual(scripts.map((script) => script[1].match(/\bsrc="([^"]+)"/)?.[1]), ['/offline-theme.js', '/offline-retry.js'])
  for (const script of scripts) assert.equal(script[2].trim(), '', 'no inline script body')
  const precached = read('public/sw.js').match(/const PRECACHE_URLS = \[([\s\S]*?)\]/)[1]
  for (const path of ['/offline-theme.js', '/offline-retry.js']) assert.ok(precached.includes(`'${path}'`), `${path} precached`)
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/, 'no external stylesheet')
  assert.doesNotMatch(html, /https?:\/\//, 'no remote resource')
})

// ---------------------------------------------------------------- S4 registration and update flow

function fakeContainer({ controller = null } = {}) {
  const calls = { register: [] }
  const listeners = {}
  const registration = {
    waiting: null,
    installing: null,
    listeners: {},
    addEventListener: (type, handler) => void (registration.listeners[type] = handler),
    update: async () => undefined,
  }
  const container = {
    controller,
    register: async (url, options) => {
      calls.register.push([url, options])
      return registration
    },
    addEventListener: (type, handler) => void (listeners[type] = handler),
    listeners,
  }
  return { container, registration, calls }
}

test('S6: nothing registers outside a production build', async () => {
  const { container, calls } = fakeContainer()
  registerServiceWorker({ enabled: false, container, whenLoaded: (run) => run() })
  await flush()
  assert.deepEqual(calls.register, [])
})

test('S6: nothing registers when the browser has no service worker support', async () => {
  assert.doesNotThrow(() => registerServiceWorker({ enabled: true, container: undefined, whenLoaded: (run) => run() }))
})

test('S6: production registers /sw.js at the root scope', async () => {
  const { container, calls } = fakeContainer()
  registerServiceWorker({ enabled: true, container, whenLoaded: (run) => run() })
  await flush()
  assert.deepEqual(calls.register, [['/sw.js', { scope: '/' }]])
})

test('S6: registration is gated by import.meta.env.PROD and main.tsx wires it', () => {
  const source = read('src/lib/registerServiceWorker.ts')
  assert.match(source, /enabled = import\.meta\.env\.PROD/)
  assert.match(source, /'serviceWorker' in navigator|navigator\.serviceWorker/)
  const main = read('src/main.tsx')
  assert.match(main, /import \{[^}]*registerServiceWorker[^}]*\} from '\.\/lib\/registerServiceWorker'/)
  assert.match(main, /registerServiceWorker\(\)/)
  assert.match(main, /installChunkErrorRecovery\(\)/)
})

// The update store is module-level state: this test must run before any test that applies an update.
test('S4: a controllerchange nobody asked for does not reload the page', async () => {
  const { container } = fakeContainer({ controller: {} })
  const reloads = []
  registerServiceWorker({ enabled: true, container, whenLoaded: (run) => run(), reload: () => reloads.push('reload') })
  await flush()
  container.listeners.controllerchange?.()
  assert.deepEqual(reloads, [])
})

test('S4: a waiting worker next to an existing controller raises the update prompt; the first install does not', async () => {
  const first = fakeContainer({ controller: null })
  registerServiceWorker({ enabled: true, container: first.container, whenLoaded: (run) => run() })
  await flush()
  const installing = { state: 'installing', listeners: {}, addEventListener: (type, handler) => void (installing.listeners[type] = handler), postMessage: () => undefined }
  first.registration.installing = installing
  first.registration.listeners.updatefound()
  installing.state = 'installed'
  installing.listeners.statechange()
  assert.equal(isUpdateReady(), false, 'first install: nothing to update')

  const waiting = { state: 'installed', posted: [], postMessage: (message) => void waiting.posted.push(message) }
  const second = fakeContainer({ controller: {} })
  second.registration.waiting = waiting
  let notified = 0
  const unsubscribe = subscribeToUpdate(() => void (notified += 1))
  registerServiceWorker({ enabled: true, container: second.container, whenLoaded: (run) => run() })
  await flush()
  assert.equal(isUpdateReady(), true)
  assert.equal(notified, 1)
  unsubscribe()

  const reloads = []
  applyUpdate({ reload: () => reloads.push('reload') })
  assert.deepEqual(waiting.posted, [{ type: 'SKIP_WAITING' }])
  assert.deepEqual(reloads, [], 'it reloads on controllerchange, not before the new worker takes over')
  second.container.listeners.controllerchange()
  second.container.listeners.controllerchange()
  assert.deepEqual(reloads, ['reload'], 'reloads exactly once')
})

test('S4: the update prompt is the toast «Hay una nueva versión de UPDS Cobija» with «Actualizar»', () => {
  const prompt = read('src/components/pwa/UpdatePrompt.tsx')
  assert.match(prompt, /Hay una nueva versión de UPDS Cobija/)
  assert.match(prompt, /children: 'Actualizar'/)
  assert.match(prompt, /applyUpdate/)
  assert.match(prompt, /timeout: 0/)
  assert.match(read('src/App.tsx'), /<UpdatePrompt \/>/)
})

test('S4: chunk load errors are recognised', () => {
  assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js')), true)
  assert.equal(isChunkLoadError(new TypeError('error loading dynamically imported module')), true)
  assert.equal(isChunkLoadError(new TypeError('Importing a module script failed.')), true)
  assert.equal(isChunkLoadError({ name: 'ChunkLoadError', message: 'Loading chunk 3 failed' }), true)
  assert.equal(isChunkLoadError(new Error('Request failed with status code 500')), false)
  assert.equal(isChunkLoadError(undefined), false)
})

test('S4: a stale chunk reloads the page once, not in a loop', () => {
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) }
  const reloads = []
  assert.equal(reloadOnce({ storage, reload: () => reloads.push(1), now: () => 1_000 }), true)
  assert.equal(reloadOnce({ storage, reload: () => reloads.push(1), now: () => 5_000 }), false, 'a second failure right after the reload is not retried')
  assert.equal(reloadOnce({ storage, reload: () => reloads.push(1), now: () => 120_000 }), true, 'a later deploy can reload again')
  assert.equal(reloads.length, 2)
})

test('S4: vite:preloadError and failed dynamic imports trigger the one-time reload', () => {
  const listeners = {}
  const target = { addEventListener: (type, handler) => void (listeners[type] = handler) }
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) }
  const reloads = []
  installChunkErrorRecovery({ enabled: true, target, storage, reload: () => reloads.push(1), now: () => 1_000 })
  let prevented = 0
  listeners['vite:preloadError']({ preventDefault: () => void (prevented += 1) })
  assert.equal(prevented, 1)
  assert.equal(reloads.length, 1)
  listeners.unhandledrejection({ reason: new TypeError('Failed to fetch dynamically imported module: x') })
  assert.equal(reloads.length, 1, 'already reloaded once')
  listeners.unhandledrejection({ reason: new Error('boom') })
  assert.equal(reloads.length, 1)
})

test('S4: chunk recovery installs nothing outside production', () => {
  const listeners = {}
  installChunkErrorRecovery({ enabled: false, target: { addEventListener: (type) => void (listeners[type] = true) } })
  assert.deepEqual(listeners, {})
})

// ---------------------------------------------------------------- S5 logout cleanup

test('S5: clearServiceWorkerCaches posts CLEAR_CACHES to the controlling worker, and is a no-op without one', () => {
  const posted = []
  clearServiceWorkerCaches({ controller: { postMessage: (message) => void posted.push(message) } })
  assert.deepEqual(posted, [{ type: 'CLEAR_CACHES' }])
  assert.doesNotThrow(() => clearServiceWorkerCaches({ controller: null }))
  assert.doesNotThrow(() => clearServiceWorkerCaches(undefined))
})

const functionBody = (source, anchor) => {
  const start = source.indexOf(anchor)
  assert.notEqual(start, -1, `${anchor} exists`)
  return source.slice(start, start + 600)
}

test('S5: staff and teacher logout clears the query cache and the service worker caches', () => {
  const auth = read('src/context/AuthContext.tsx')
  const logout = functionBody(auth, 'const logout = useCallback(')
  assert.match(logout, /localStorage\.removeItem\(TOKEN_KEY\)/)
  assert.match(logout, /queryClient\.clear\(\)/)
  assert.match(logout, /clearServiceWorkerCaches\(\)/)
  assert.match(auth, /import \{[^}]*clearServiceWorkerCaches[^}]*\} from '@\/lib\/registerServiceWorker'/)
  assert.match(auth, /const queryClient = useQueryClient\(\)/)
})

test('S5: student logout clears the query cache and the service worker caches', () => {
  const hooks = read('src/api/hooks/useStudentPortal.ts')
  const logout = functionBody(hooks, 'export function useStudentLogout()')
  assert.match(logout, /localStorage\.removeItem\(STUDENT_TOKEN_KEY\)/)
  assert.match(logout, /queryClient\.clear\(\)/)
  assert.match(logout, /clearServiceWorkerCaches\(\)/)
  assert.doesNotMatch(logout, /removeQueries/, 'clearing only the student keys would leave other users data in memory')
})

// ---------------------------------------------------------------- S6 nginx and build

test('S6: nginx serves /sw.js and the manifest uncached, the manifest as application/manifest+json, existing locations intact', () => {
  const conf = readFileSync(resolve(repo, 'deploy/nginx/app-nginx.conf'), 'utf8')
  const block = (name) => conf.match(new RegExp(`location = ${name.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1]
  const sw = block('/sw.js')
  assert.ok(sw, 'location = /sw.js')
  assert.match(sw, /add_header Cache-Control "no-cache"/)
  const webmanifest = block('/manifest.webmanifest')
  assert.ok(webmanifest, 'location = /manifest.webmanifest')
  assert.match(webmanifest, /add_header Cache-Control "no-cache"/)
  assert.match(webmanifest, /default_type application\/manifest\+json/)
  for (const kept of ['location = /health', 'location = /ready', 'location ^~ /api/twilio/whatsapp/', 'location /api/ {', 'location /uploads/ {', 'location /assets/ {', 'location / {']) {
    assert.ok(conf.includes(kept), kept)
  }
})

test('S4: the build stamps sw.js through scripts/stamp-sw.mjs and test:pwa runs both PWA checks', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.match(pkg.scripts.build, /vite build && node scripts\/stamp-sw\.mjs dist$/)
  assert.equal(pkg.scripts['test:pwa'], 'node --experimental-strip-types --test scripts/check-pwa.mjs scripts/check-pwa-multitab.mjs')
})

function fakeDist() {
  const dist = mkdtempSync(join(tmpdir(), 'sipad-dist-'))
  mkdirSync(join(dist, 'icons'))
  mkdirSync(join(dist, 'assets'))
  const files = {
    'index.html': '<html>shell</html>',
    'offline.html': '<html>offline</html>',
    'theme-init.js': 'theme',
    'launch-retry.js': 'retry',
    'offline-theme.js': 'offline theme',
    'offline-retry.js': 'offline retry',
    'manifest.webmanifest': '{"name":"SIPAD"}',
    'icons/icon-192.png': 'icon-192',
    'icons/icon-512.png': 'icon-512',
    'assets/index-abc123.js': 'hashed asset',
    'sw.js': "const BUILD_ID = '__BUILD_ID__'\n",
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dist, name), content)
  return dist
}

const stampedId = (dist) => readFileSync(join(dist, 'sw.js'), 'utf8').match(/BUILD_ID = '([^']+)'/)[1]

test('S4: the build id changes when any file of the shell changes, not only index.html', () => {
  const ids = new Set()
  const scratch = []
  try {
    const baseline = fakeDist()
    scratch.push(baseline)
    ids.add(buildId(baseline))
    for (const [file, content] of [
      ['index.html', '<html>other shell</html>'],
      ['offline.html', '<html>other offline</html>'],
      ['theme-init.js', 'other theme'],
      ['launch-retry.js', 'other retry'],
      ['offline-theme.js', 'other offline theme'],
      ['offline-retry.js', 'other offline retry'],
      ['manifest.webmanifest', '{"name":"SIPAD 2"}'],
      ['icons/icon-192.png', 'new icon'],
      ['sw.js', "const BUILD_ID = '__BUILD_ID__' // changed\n"],
    ]) {
      const dist = fakeDist()
      scratch.push(dist)
      writeFileSync(join(dist, file), content)
      ids.add(buildId(dist))
    }
    const renamed = fakeDist()
    scratch.push(renamed)
    renameSync(join(renamed, 'icons/icon-512.png'), join(renamed, 'icons/icon-512-new.png'))
    ids.add(buildId(renamed))
    assert.equal(ids.size, 11, 'every variant has its own id')
    const same = fakeDist()
    scratch.push(same)
    assert.equal(buildId(same), buildId(baseline), 'the id depends on the content only')
    writeFileSync(join(same, 'assets/index-abc123.js'), 'a different hashed asset')
    assert.equal(buildId(same), buildId(baseline), 'hashed assets already carry their hash in the file name')
  } finally {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  }
})

test('S4: the build id changes when a lazy route chunk is added, removed or renamed (changed content = new hash name)', () => {
  const scratch = []
  try {
    const baseline = fakeDist()
    scratch.push(baseline)
    const ids = new Set([buildId(baseline)])
    const added = fakeDist()
    scratch.push(added)
    writeFileSync(join(added, 'assets/DashboardPage-def456.js'), 'a lazy route chunk')
    ids.add(buildId(added))
    const removed = fakeDist()
    scratch.push(removed)
    rmSync(join(removed, 'assets/index-abc123.js'))
    ids.add(buildId(removed))
    const renamed = fakeDist()
    scratch.push(renamed)
    renameSync(join(renamed, 'assets/index-abc123.js'), join(renamed, 'assets/index-fff999.js'))
    ids.add(buildId(renamed))
    assert.equal(ids.size, 4, 'every variant has its own id')
  } finally {
    for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  }
})

test('S4: stamping replaces every placeholder with the id of the shell', () => {
  const dist = fakeDist()
  try {
    writeFileSync(join(dist, 'sw.js'), "const BUILD_ID = '__BUILD_ID__'\nconst again = '__BUILD_ID__'\n")
    const expected = buildId(dist)
    assert.equal(stampServiceWorker(dist), expected)
    const stamped = readFileSync(join(dist, 'sw.js'), 'utf8')
    assert.equal(stamped, `const BUILD_ID = '${expected}'\nconst again = '${expected}'\n`)
    assert.match(expected, /^[0-9a-f]{12}$/)
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
})

test('S4: stamping fails loudly when the placeholder is missing, and leaves the worker untouched', () => {
  const dist = fakeDist()
  try {
    writeFileSync(join(dist, 'sw.js'), "const BUILD_ID = '__RENAMED__'\n")
    assert.throws(() => stampServiceWorker(dist), /__BUILD_ID__ not found/)
    assert.equal(readFileSync(join(dist, 'sw.js'), 'utf8'), "const BUILD_ID = '__RENAMED__'\n")
    const run = spawnSync(process.execPath, [resolve(root, 'scripts/stamp-sw.mjs'), dist], { encoding: 'utf8' })
    assert.equal(run.status, 1, 'the build step exits non-zero')
    assert.match(run.stderr, /__BUILD_ID__ not found/)
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
})

test('S4: the stamp script as a command stamps dist and exits 0', () => {
  const dist = fakeDist()
  try {
    const run = spawnSync(process.execPath, [resolve(root, 'scripts/stamp-sw.mjs'), dist], { encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.match(stampedId(dist), /^[0-9a-f]{12}$/)
    assert.match(run.stdout, new RegExp(`build id ${stampedId(dist)}`))
  } finally {
    rmSync(dist, { recursive: true, force: true })
  }
})
