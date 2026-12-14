/*
 * SIPAD service worker: app shell only.
 * It caches the offline page, the manifest, the icons and the hashed /assets/* files, nothing else.
 * Anything that can carry user data (/api, /uploads, /health, /ready, requests with Authorization,
 * non-GET, cross-origin, Range) goes straight to the network and is never read or written here.
 * The build (scripts/stamp-sw.mjs) stamps BUILD_ID with a hash of the whole shell — index.html, offline.html,
 * the manifest, the icons and this file — so any deploy that changes them changes this file and the browser
 * installs the new worker (it waits until the user accepts the update prompt).
 */
const BUILD_ID = '__BUILD_ID__'
const CACHE_PREFIX = 'sipad-'
const SHELL_CACHE = `sipad-shell-${BUILD_ID}`
const RUNTIME_CACHE = `sipad-runtime-${BUILD_ID}`
const OFFLINE_URL = '/offline.html'
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-16.png',
  '/icons/favicon-32.png',
  '/icons/favicon-48.png',
]
const NEVER_CACHED_ROOTS = ['/api', '/uploads', '/health', '/ready']

function isNeverCached(pathname) {
  return NEVER_CACHED_ROOTS.some((root) => pathname === root || pathname.startsWith(`${root}/`))
}

/** What to do with a request: 'bypass' (not ours), 'shell', 'asset' or 'navigate'. */
function routeFor(request) {
  if (request.method !== 'GET') return 'bypass'
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return 'bypass'
  if (isNeverCached(url.pathname)) return 'bypass'
  if (request.headers.has('authorization') || request.headers.has('range')) return 'bypass'
  if (request.mode === 'navigate') return 'navigate'
  if (url.pathname.startsWith('/assets/')) return 'asset'
  if (PRECACHE_URLS.includes(url.pathname)) return 'shell'
  return 'bypass'
}

async function fromShell(request) {
  const cached = await caches.match(request, { cacheName: SHELL_CACHE })
  return cached ?? fetch(request)
}

async function cacheFirst(request, event) {
  const cache = await caches.open(RUNTIME_CACHE)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.status === 200) event.waitUntil(cache.put(request, response.clone()))
  return response
}

async function networkFirstNavigation(request) {
  try {
    return await fetch(request)
  } catch {
    const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE })
    return offline ?? Response.error()
  }
}

self.addEventListener('install', (event) => {
  // No skipWaiting here: the new worker waits until the page asks for it (SKIP_WAITING).
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== RUNTIME_CACHE)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const route = routeFor(event.request)
  if (route === 'bypass') return
  if (route === 'navigate') event.respondWith(networkFirstNavigation(event.request))
  else if (route === 'asset') event.respondWith(cacheFirst(event.request, event))
  else event.respondWith(fromShell(event.request))
})

self.addEventListener('message', (event) => {
  const type = event.data?.type
  if (type === 'SKIP_WAITING') self.skipWaiting()
  if (type === 'CLEAR_CACHES') {
    // Logout on a shared device: drop everything but the offline shell.
    event.waitUntil(
      caches
        .keys()
        .then((names) =>
          Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE).map((name) => caches.delete(name))),
        ),
    )
  }
})
