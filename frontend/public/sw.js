/*
 * SIPAD service worker: app shell only.
 * It caches the offline page, the manifest, the icons and the hashed /assets/* files, nothing else.
 * Anything that can carry user data (/api, /uploads, /health, /ready, requests with Authorization,
 * non-GET, cross-origin, Range) goes straight to the network and is never read or written here.
 * The build (scripts/stamp-sw.mjs) stamps BUILD_ID with a hash of the whole shell — index.html, offline.html,
 * the manifest, the icons, this file and the names of the hashed route chunks in /assets — so any deploy that changes
 * them changes this file and the browser installs the new worker (it waits until the user accepts the update prompt).
 * Route chunks are cached the first time a page asks for them (cache-first), not up front.
 */
const BUILD_ID = '__BUILD_ID__'
const CACHE_PREFIX = 'sipad-'
const SHELL_CACHE = `sipad-shell-${BUILD_ID}`
const RUNTIME_CACHE = `sipad-runtime-${BUILD_ID}`
const OFFLINE_URL = '/offline.html'
const PRECACHE_URLS = [
  OFFLINE_URL,
  '/offline-theme.js',
  '/offline-retry.js',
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

// ---- Web Push (S5/S6): show the notification, open its screen, ask the page to resubscribe ----
// The helpers mirror src/lib/pushNotifications.ts (scripts/check-push-notifications.mjs runs both on the same cases).
const PUSH_ICON = '/icons/icon-192.png'
const PUSH_BADGE = '/icons/favicon-48.png'
const PORTAL_ROOTS = { teacher: '/portal', student: '/estudiante' }
const PORTAL_HISTORY = { teacher: '/portal/notifications', student: '/estudiante/notificaciones' }

function readPushPayload(event) {
  const generic = { title: 'UPDS Cobija', body: '', url: null }
  let value
  try {
    value = event.data ? event.data.json() : null
  } catch {
    return generic
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return generic
  const payload = {
    title: typeof value.title === 'string' && value.title ? value.title : generic.title,
    body: typeof value.body === 'string' ? value.body : '',
    url: typeof value.url === 'string' ? value.url : null,
  }
  if (typeof value.tag === 'string' && value.tag) payload.tag = value.tag
  if (typeof value.notification_id === 'number') payload.notification_id = value.notification_id
  if (value.audience === 'teacher' || value.audience === 'student') payload.audience = value.audience
  return payload
}

/** Same origin and inside /portal or /estudiante (only the audience's own portal when it is known); otherwise the audience's history page. */
function resolveClickUrl(url, audience) {
  const origin = self.location.origin
  const fallback = audience ? PORTAL_HISTORY[audience] : '/'
  if (typeof url !== 'string' || !(url.startsWith('/') || /^https?:\/\//i.test(url))) return fallback
  let parsed
  try {
    parsed = new URL(url, origin)
  } catch {
    return fallback
  }
  if (parsed.origin !== origin) return fallback
  const roots = audience ? [PORTAL_ROOTS[audience]] : Object.values(PORTAL_ROOTS)
  const inPortal = roots.some((root) => parsed.pathname === root || parsed.pathname.startsWith(`${root}/`))
  return inPortal ? `${parsed.pathname}${parsed.search}${parsed.hash}` : fallback
}

self.addEventListener('push', (event) => {
  const payload = readPushPayload(event)
  const tag = payload.tag ?? (payload.notification_id !== undefined ? `sipad-${payload.notification_id}` : undefined)
  const data = { url: resolveClickUrl(payload.url, payload.audience) }
  if (payload.notification_id !== undefined) data.notification_id = payload.notification_id
  if (payload.audience) data.audience = payload.audience
  const options = { body: payload.body, icon: PUSH_ICON, badge: PUSH_BADGE, data }
  if (tag) options.tag = tag
  event.waitUntil(self.registration.showNotification(payload.title, options))
})

async function openNotificationTarget(path) {
  const target = new URL(path, self.location.origin).href
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const ours = windows.find((client) => new URL(client.url).origin === self.location.origin)
  if (ours) {
    try {
      const focused = await ours.focus()
      await (focused ?? ours).navigate(target)
      return
    } catch {
      // Not controlled by this worker or already gone: open a new window instead.
    }
  }
  await self.clients.openWindow(target)
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data ?? {}
  event.waitUntil(openNotificationTarget(resolveClickUrl(data.url, data.audience)))
})

// Re-subscribing needs the session token, which only a page has: tell the open pages (a page opened later checks on load).
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windows) => windows.forEach((client) => client.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGE' }))),
  )
})
