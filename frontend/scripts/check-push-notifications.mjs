import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'

import {
  PUSH_BADGE,
  PUSH_ICON,
  notificationFromPayload,
  optInState,
  parsePushPayload,
  pushSupport,
  resolveNotificationUrl,
  safeNotificationPath,
  urlBase64ToUint8Array,
} from '../src/lib/pushNotifications.ts'
import { enablePush, inspectPush, releasePortalSubscription } from '../src/lib/pushSubscription.ts'
import { es } from '../src/i18n/student/es.ts'
import { ptBR } from '../src/i18n/student/pt-BR.ts'

// Web Push, frontend: pure helpers, the opt-in flow with fakes, the service worker handlers and the wiring (S5, S6, S8).

const root = resolve(import.meta.dirname, '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const plain = (value) => JSON.parse(JSON.stringify(value))
const ORIGIN = 'https://sipad.test'

// ---------------------------------------------------------------- urlBase64ToUint8Array

test('urlBase64ToUint8Array decodes unpadded base64url into bytes', () => {
  assert.deepEqual([...urlBase64ToUint8Array('AQAB')], [1, 0, 1])
  // `-` and `_` stand for `+` and `/`; the missing `=` padding is restored.
  assert.deepEqual([...urlBase64ToUint8Array('-_8')], [251, 255])
  assert.deepEqual([...urlBase64ToUint8Array('aGk')], [104, 105])
  assert.equal(urlBase64ToUint8Array('').length, 0)
})

// ---------------------------------------------------------------- support / permission state machine

const chrome = { hasServiceWorker: true, hasPushManager: true, hasNotification: true, userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120', platform: 'Linux armv81', maxTouchPoints: 5, standalone: false }
const iphoneTab = { hasServiceWorker: true, hasPushManager: false, hasNotification: false, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) Safari/604.1', platform: 'iPhone', maxTouchPoints: 5, standalone: false }

test('pushSupport tells apart supported, iPhone not installed and unsupported', () => {
  assert.equal(pushSupport(chrome), 'supported')
  assert.equal(pushSupport(iphoneTab), 'ios-install')
  // Installed on the home screen (iOS 16.4+): the APIs exist and push works.
  assert.equal(pushSupport({ ...iphoneTab, hasPushManager: true, hasNotification: true, standalone: true }), 'supported')
  // iPadOS reports a Mac platform with touch points.
  assert.equal(pushSupport({ ...iphoneTab, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', platform: 'MacIntel', maxTouchPoints: 5 }), 'ios-install')
  // A Mac without touch is not an iPhone: it is just unsupported.
  assert.equal(pushSupport({ ...iphoneTab, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', platform: 'MacIntel', maxTouchPoints: 0 }), 'unsupported')
  assert.equal(pushSupport({ ...chrome, hasPushManager: false }), 'unsupported')
  assert.equal(pushSupport({ ...chrome, hasServiceWorker: false }), 'unsupported')
  assert.equal(pushSupport({ ...chrome, hasNotification: false }), 'unsupported')
  // Installed but still without the APIs (iOS older than 16.4): nothing to explain about installing.
  assert.equal(pushSupport({ ...iphoneTab, standalone: true }), 'unsupported')
})

test('optInState combines support, the registration, the permission and this portal subscription', () => {
  const base = { support: 'supported', hasRegistration: true, permission: 'default', subscribedHere: false }
  assert.equal(optInState(base), 'idle')
  assert.equal(optInState({ ...base, support: 'ios-install' }), 'ios-install')
  assert.equal(optInState({ ...base, support: 'unsupported' }), 'unsupported')
  // Without a service worker registration (development) the control says it is not available.
  assert.equal(optInState({ ...base, hasRegistration: false }), 'unavailable')
  assert.equal(optInState({ ...base, permission: 'denied' }), 'blocked')
  assert.equal(optInState({ ...base, permission: 'denied', subscribedHere: true }), 'blocked')
  assert.equal(optInState({ ...base, permission: 'granted' }), 'idle')
  assert.equal(optInState({ ...base, permission: 'granted', subscribedHere: true }), 'active')
  assert.equal(optInState({ ...base, permission: 'default', subscribedHere: true }), 'idle')
})

// ---------------------------------------------------------------- payload -> notification

test('notificationFromPayload maps the payload to the notification title and options', () => {
  const payload = { title: 'Planilla publicada', body: 'Se publicó tu planilla de octubre', url: '/portal/planilla', tag: 'billing-12', notification_id: 12, audience: 'teacher' }
  const { title, options } = notificationFromPayload(payload, ORIGIN)
  assert.equal(title, 'Planilla publicada')
  assert.equal(options.body, 'Se publicó tu planilla de octubre')
  assert.equal(options.icon, PUSH_ICON)
  assert.equal(options.badge, PUSH_BADGE)
  assert.match(PUSH_ICON, /^\/icons\//)
  assert.match(PUSH_BADGE, /^\/icons\//)
  assert.equal(options.tag, 'billing-12')
  assert.deepEqual(plain(options.data), { url: '/portal/planilla', notification_id: 12, audience: 'teacher' })
})

test('notificationFromPayload falls back to safe values for a thin or hostile payload', () => {
  const thin = notificationFromPayload({ title: '', body: '', url: null, audience: 'student' }, ORIGIN)
  assert.equal(thin.title, 'UPDS Cobija')
  assert.equal(thin.options.data.url, '/estudiante/notificaciones')
  assert.equal(thin.options.tag, undefined)
  const hostile = notificationFromPayload({ title: 'x', body: 'y', url: 'https://evil.test/portal/x', audience: 'teacher' }, ORIGIN)
  assert.equal(hostile.options.data.url, '/portal/notifications')
  const tagged = notificationFromPayload({ title: 'x', body: 'y', url: '/portal', notification_id: 7, audience: 'teacher' }, ORIGIN)
  assert.equal(tagged.options.tag, 'sipad-7')
})

test('parsePushPayload reads the JSON payload and survives anything else', () => {
  const parsed = parsePushPayload('{"title":"T","body":"B","url":"/estudiante/rematricula","tag":"g","notification_id":3,"audience":"student"}')
  assert.deepEqual(plain(parsed), { title: 'T', body: 'B', url: '/estudiante/rematricula', tag: 'g', notification_id: 3, audience: 'student' })
  for (const bad of ['', 'not json', '[]', '42', 'null', undefined, null]) {
    const fallback = parsePushPayload(bad)
    assert.equal(fallback.title, 'UPDS Cobija')
    assert.equal(fallback.url, null)
  }
  assert.equal(parsePushPayload('{"title":5,"audience":"admin"}').audience, undefined)
})

// ---------------------------------------------------------------- click URL resolution

const CLICK_CASES = [
  // [input, audience, expected]
  ['/portal/planilla', 'teacher', '/portal/planilla'],
  ['/portal', 'teacher', '/portal'],
  ['/portal/notifications?x=1#top', 'teacher', '/portal/notifications?x=1#top'],
  ['/estudiante/rematricula', 'student', '/estudiante/rematricula'],
  ['/estudiante', 'student', '/estudiante'],
  [`${ORIGIN}/estudiante/horario`, 'student', '/estudiante/horario'],
  ['/estudiante/rematricula', undefined, '/estudiante/rematricula'],
  ['/portal/planilla', undefined, '/portal/planilla'],
  // Another portal's path for this audience.
  ['/estudiante/rematricula', 'teacher', null],
  ['/portal/planilla', 'student', null],
  // Other app areas, look-alike prefixes, other origins and non-http schemes.
  ['/admin', undefined, null],
  ['/', undefined, null],
  ['/portalx/hack', undefined, null],
  ['/estudiantes', undefined, null],
  ['/portal/../users', undefined, null],
  ['//evil.test/portal/x', undefined, null],
  ['/\\evil.test/portal/x', undefined, null],
  ['https://evil.test/portal/x', undefined, null],
  ['javascript:alert(1)', undefined, null],
  ['portal/x', undefined, null],
  ['', undefined, null],
  [null, undefined, null],
  [undefined, undefined, null],
  [42, undefined, null],
]

test('safeNotificationPath only accepts same-origin /portal and /estudiante paths of the audience', () => {
  for (const [input, audience, expected] of CLICK_CASES) {
    assert.equal(safeNotificationPath(input, ORIGIN, audience), expected, `${String(input)} (${audience})`)
  }
})

test('resolveNotificationUrl falls back to the notifications page of the audience', () => {
  assert.equal(resolveNotificationUrl('/portal/planilla', ORIGIN, 'teacher'), '/portal/planilla')
  assert.equal(resolveNotificationUrl('https://evil.test/portal', ORIGIN, 'teacher'), '/portal/notifications')
  assert.equal(resolveNotificationUrl(null, ORIGIN, 'student'), '/estudiante/notificaciones')
  assert.equal(resolveNotificationUrl('/admin', ORIGIN, undefined), '/')
})

// ---------------------------------------------------------------- opt-in flow with fakes

function fakeBrowser({ permission = 'default', asked = 'granted', registration = true, subscription = null, env = chrome } = {}) {
  const store = new Map()
  const calls = { subscribe: [], requestPermission: 0 }
  const state = { permission, subscription }
  const pushManager = {
    getSubscription: async () => state.subscription,
    subscribe: async (options) => {
      calls.subscribe.push(options)
      state.subscription = {
        endpoint: 'https://push.test/endpoint-1',
        toJSON: () => ({ endpoint: 'https://push.test/endpoint-1', keys: { p256dh: 'P256', auth: 'AUTH' } }),
      }
      return state.subscription
    },
  }
  const deps = {
    env,
    permission: () => state.permission,
    requestPermission: async () => {
      calls.requestPermission += 1
      state.permission = asked
      return asked
    },
    getRegistration: async () => (registration ? { pushManager } : undefined),
    storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value), removeItem: (key) => void store.delete(key) },
    readToken: () => 'secret-token',
  }
  return { deps, calls, store, state }
}

function fakeHttp({ publicKey = 'AQAB', failPost = false, failDelete = false } = {}) {
  const log = []
  return {
    log,
    get: async (url) => {
      log.push(['GET', url])
      return { data: { public_key: publicKey } }
    },
    post: async (url, body) => {
      log.push(['POST', url, body])
      if (failPost) throw new Error('boom')
      return { status: 204 }
    },
    delete: async (url, config) => {
      log.push(['DELETE', url, config?.data, config?.headers])
      if (failDelete) throw new Error('offline')
      return { status: 204 }
    },
  }
}

const portals = (http) => ({
  teacher: { portal: 'teacher', http, basePath: '/portal/push', owner: '42' },
  student: { portal: 'student', http, basePath: '/push', owner: '7' },
})
const registered = (endpoint, owner) => JSON.stringify({ owner, endpoint })

test('enablePush asks permission, subscribes with the server key and registers the subscription of the portal', async () => {
  const { deps, calls, store } = fakeBrowser()
  const http = fakeHttp()
  const result = await enablePush(portals(http).teacher, deps)
  assert.equal(result, 'active')
  assert.equal(calls.requestPermission, 1)
  assert.deepEqual(calls.subscribe.map((options) => options.userVisibleOnly), [true])
  assert.deepEqual([...calls.subscribe[0].applicationServerKey], [1, 0, 1])
  assert.deepEqual(plain(http.log), [
    ['GET', '/portal/push/public-key'],
    ['POST', '/portal/push/subscriptions', { endpoint: 'https://push.test/endpoint-1', keys: { p256dh: 'P256', auth: 'AUTH' } }],
  ])
  assert.equal(store.get('sipad.push.teacher'), registered('https://push.test/endpoint-1', '42'))
  assert.equal(store.has('sipad.push.student'), false)
})

test('enablePush does not prompt again when the permission is already granted and reuses the browser subscription', async () => {
  const existing = { endpoint: 'https://push.test/existing', toJSON: () => ({ endpoint: 'https://push.test/existing', keys: { p256dh: 'PP', auth: 'AA' } }) }
  const { deps, calls, store } = fakeBrowser({ permission: 'granted', subscription: existing })
  const http = fakeHttp()
  assert.equal(await enablePush(portals(http).student, deps), 'active')
  assert.equal(calls.requestPermission, 0)
  assert.equal(calls.subscribe.length, 0)
  assert.deepEqual(plain(http.log[1]), ['POST', '/push/subscriptions', { endpoint: 'https://push.test/existing', keys: { p256dh: 'PP', auth: 'AA' } }])
  assert.equal(store.get('sipad.push.student'), registered('https://push.test/existing', '7'))
})

test('enablePush: a denied or dismissed prompt registers nothing', async () => {
  const denied = fakeBrowser({ asked: 'denied' })
  const httpDenied = fakeHttp()
  assert.equal(await enablePush(portals(httpDenied).teacher, denied.deps), 'blocked')
  assert.deepEqual(httpDenied.log, [])
  assert.equal(denied.calls.subscribe.length, 0)

  const dismissed = fakeBrowser({ asked: 'default' })
  assert.equal(await enablePush(portals(fakeHttp()).teacher, dismissed.deps), 'idle')

  const blocked = fakeBrowser({ permission: 'denied' })
  assert.equal(await enablePush(portals(fakeHttp()).teacher, blocked.deps), 'blocked')
  assert.equal(blocked.calls.requestPermission, 0, 'a blocked site cannot be asked again')
})

test('enablePush: unsupported, development and server problems', async () => {
  const noRegistration = fakeBrowser({ registration: false })
  assert.equal(await enablePush(portals(fakeHttp()).teacher, noRegistration.deps), 'unavailable')
  assert.equal(noRegistration.calls.requestPermission, 0, 'no prompt without a worker to deliver to')

  const ios = fakeBrowser({ env: iphoneTab })
  assert.equal(await enablePush(portals(fakeHttp()).teacher, ios.deps), 'ios-install')
  assert.equal(ios.calls.requestPermission, 0)

  const noKey = fakeBrowser()
  await assert.rejects(enablePush(portals(fakeHttp({ publicKey: null })).teacher, noKey.deps), { code: 'server-not-configured' })
  assert.equal(noKey.calls.subscribe.length, 0)

  const failed = fakeBrowser()
  await assert.rejects(enablePush(portals(fakeHttp({ failPost: true })).teacher, failed.deps), { code: 'failed' })
  assert.equal(failed.store.has('sipad.push.teacher'), false, 'a registration the server did not accept is not remembered')
})

test('inspectPush reads the state without prompting and flags a lost subscription for a silent resync', async () => {
  const idle = fakeBrowser()
  assert.deepEqual(await inspectPush(portals(fakeHttp()).teacher, idle.deps), { state: 'idle', needsResync: false })
  assert.equal(idle.calls.requestPermission, 0)

  const dev = fakeBrowser({ registration: false })
  assert.equal((await inspectPush(portals(fakeHttp()).teacher, dev.deps)).state, 'unavailable')

  const sub = { endpoint: 'https://push.test/endpoint-1' }
  const active = fakeBrowser({ permission: 'granted', subscription: sub })
  active.store.set('sipad.push.teacher', registered(sub.endpoint, '42'))
  assert.deepEqual(await inspectPush(portals(fakeHttp()).teacher, active.deps), { state: 'active', needsResync: false })
  // Same browser subscription, but the student portal never registered it: idle, no resync (never opted in).
  assert.deepEqual(await inspectPush(portals(fakeHttp()).student, active.deps), { state: 'idle', needsResync: false })

  // Someone else on this device registered it: it does not count for the current user, and nothing is resynced for them.
  const other = fakeBrowser({ permission: 'granted', subscription: sub })
  other.store.set('sipad.push.teacher', registered(sub.endpoint, '99'))
  assert.deepEqual(await inspectPush(portals(fakeHttp()).teacher, other.deps), { state: 'idle', needsResync: false })

  // The browser rotated the subscription: this portal remembers an endpoint that no longer exists.
  const rotated = fakeBrowser({ permission: 'granted', subscription: { endpoint: 'https://push.test/new' } })
  rotated.store.set('sipad.push.teacher', registered('https://push.test/old', '42'))
  assert.deepEqual(await inspectPush(portals(fakeHttp()).teacher, rotated.deps), { state: 'idle', needsResync: true })

  const blocked = fakeBrowser({ permission: 'denied' })
  blocked.store.set('sipad.push.teacher', registered('https://push.test/old', '42'))
  assert.deepEqual(await inspectPush(portals(fakeHttp()).teacher, blocked.deps), { state: 'blocked', needsResync: false })
})

test('logout releases only the subscription of that portal, with its own token, and never throws', async () => {
  const { deps, store } = fakeBrowser()
  store.set('sipad.push.teacher', registered('https://push.test/endpoint-1', '42'))
  store.set('sipad.push.student', registered('https://push.test/endpoint-1', '7'))
  const http = fakeHttp()
  await releasePortalSubscription(portals(http).teacher, deps)
  assert.deepEqual(plain(http.log), [['DELETE', '/portal/push/subscriptions', { endpoint: 'https://push.test/endpoint-1' }, { Authorization: 'Bearer secret-token' }]])
  assert.equal(store.has('sipad.push.teacher'), false)
  assert.equal(store.get('sipad.push.student'), registered('https://push.test/endpoint-1', '7'))

  // This device never opted in for the portal: nothing to delete.
  const idle = fakeHttp()
  await releasePortalSubscription(portals(idle).teacher, deps)
  assert.deepEqual(idle.log, [])

  // A failing API or a broken storage must not stop the logout.
  const failing = fakeHttp({ failDelete: true })
  await assert.doesNotReject(releasePortalSubscription(portals(failing).student, deps))
  assert.equal(failing.log.length, 1)
  const broken = { ...deps, storage: { getItem: () => { throw new Error('blocked') }, setItem: () => undefined, removeItem: () => undefined } }
  await assert.doesNotReject(releasePortalSubscription(portals(fakeHttp()).student, broken))
})

// ---------------------------------------------------------------- service worker, executed with fakes

function createWorker({ clients = [] } = {}) {
  const listeners = {}
  const shown = []
  const closed = []
  const opened = []
  const posted = []
  const matchAllArgs = []
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type, handler) => void (listeners[type] = handler),
    skipWaiting: () => undefined,
    registration: { showNotification: async (title, options) => void shown.push({ title, options }) },
    clients: {
      claim: async () => undefined,
      matchAll: async (options) => {
        matchAllArgs.push(options)
        return clients
      },
      openWindow: async (url) => void opened.push(url),
    },
  }
  vm.runInNewContext(read('public/sw.js'), { self, caches: {}, fetch: async () => new Response('x'), URL, Response, Promise, console, JSON })
  const dispatch = async (type, event) => {
    const waits = []
    listeners[type]?.({ ...event, waitUntil: (promise) => void waits.push(promise) })
    await Promise.all(waits)
  }
  return { listeners, shown, closed, opened, posted, matchAllArgs, dispatch }
}

const pushEvent = (payload) => ({ data: { json: () => (typeof payload === 'string' ? JSON.parse(payload) : payload), text: () => (typeof payload === 'string' ? payload : JSON.stringify(payload)) } })
const clickEvent = (data, closed = []) => ({ notification: { data, close: () => void closed.push(true) } })

test('sw.js keeps its caching and message handlers and adds the three push handlers', () => {
  const worker = createWorker()
  for (const type of ['install', 'activate', 'fetch', 'message', 'push', 'notificationclick', 'pushsubscriptionchange']) {
    assert.equal(typeof worker.listeners[type], 'function', type)
  }
  const source = read('public/sw.js')
  assert.match(source, /const BUILD_ID = '__BUILD_ID__'/)
  assert.match(source, /SKIP_WAITING/)
  assert.match(source, /CLEAR_CACHES/)
})

test('sw.js push shows the notification built from the JSON payload', async () => {
  const worker = createWorker()
  await worker.dispatch('push', pushEvent({ title: 'Tu planilla', body: 'Bs 3.043,20', url: '/portal/planilla', tag: 'billing-1', notification_id: 1, audience: 'teacher' }))
  assert.equal(worker.shown.length, 1)
  const [{ title, options }] = worker.shown
  assert.equal(title, 'Tu planilla')
  assert.equal(options.body, 'Bs 3.043,20')
  assert.equal(options.icon, PUSH_ICON)
  assert.equal(options.badge, PUSH_BADGE)
  assert.equal(options.tag, 'billing-1')
  assert.deepEqual(plain(options.data), { url: '/portal/planilla', notification_id: 1, audience: 'teacher' })
})

test('sw.js push with an empty, unreadable or hostile payload still shows a safe notification', async () => {
  const worker = createWorker()
  await worker.dispatch('push', { data: null })
  await worker.dispatch('push', pushEvent('not json'))
  await worker.dispatch('push', pushEvent({ title: 'x', body: 'y', url: 'https://evil.test/portal/z', audience: 'student' }))
  assert.equal(worker.shown.length, 3)
  assert.equal(worker.shown[0].title, 'UPDS Cobija')
  assert.equal(worker.shown[1].title, 'UPDS Cobija')
  assert.equal(worker.shown[2].options.data.url, '/estudiante/notificaciones')
})

test('sw.js notificationclick closes the notification and focuses an existing same-origin client on the target', async () => {
  const navigations = []
  const focused = []
  const make = (url, label) => {
    const client = { url, focus: async () => (focused.push(label), client), navigate: async (to) => void navigations.push([label, to]) }
    return client
  }
  const worker = createWorker({ clients: [make('https://other.test/portal', 'foreign'), make(`${ORIGIN}/estudiante`, 'ours')] })
  const closed = []
  await worker.dispatch('notificationclick', clickEvent({ url: '/estudiante/rematricula', audience: 'student' }, closed))
  assert.equal(closed.length, 1)
  assert.deepEqual(plain(worker.matchAllArgs[0]), { type: 'window', includeUncontrolled: true })
  assert.deepEqual(focused, ['ours'])
  assert.deepEqual(navigations, [['ours', `${ORIGIN}/estudiante/rematricula`]])
  assert.deepEqual(worker.opened, [])
})

test('sw.js notificationclick opens a window when no client of this origin exists', async () => {
  const worker = createWorker({ clients: [{ url: 'https://other.test/portal', focus: async () => assert.fail('foreign client focused'), navigate: async () => assert.fail('foreign client navigated') }] })
  await worker.dispatch('notificationclick', clickEvent({ url: '/portal/planilla', audience: 'teacher' }))
  assert.deepEqual(worker.opened, [`${ORIGIN}/portal/planilla`])
})

test('sw.js notificationclick never navigates outside /portal and /estudiante', async () => {
  const worker = createWorker()
  await worker.dispatch('notificationclick', clickEvent({ url: 'https://evil.test/portal/x', audience: 'teacher' }))
  await worker.dispatch('notificationclick', clickEvent({ url: '/users', audience: 'teacher' }))
  await worker.dispatch('notificationclick', clickEvent({ url: '/portal/planilla', audience: 'student' }))
  await worker.dispatch('notificationclick', clickEvent(undefined))
  assert.deepEqual(worker.opened, [`${ORIGIN}/portal/notifications`, `${ORIGIN}/portal/notifications`, `${ORIGIN}/estudiante/notificaciones`, `${ORIGIN}/`])
})

test('sw.js notificationclick falls back to a new window when the client cannot navigate', async () => {
  const client = { url: `${ORIGIN}/portal`, focus: async () => client, navigate: async () => { throw new Error('not controlled') } }
  const worker = createWorker({ clients: [client] })
  await worker.dispatch('notificationclick', clickEvent({ url: '/portal/planilla', audience: 'teacher' }))
  assert.deepEqual(worker.opened, [`${ORIGIN}/portal/planilla`])
})

test('sw.js resolves click URLs exactly like the app helper', async () => {
  for (const [input, audience, expected] of CLICK_CASES) {
    const worker = createWorker()
    await worker.dispatch('notificationclick', clickEvent({ url: input, audience }))
    const fallback = resolveNotificationUrl(input, ORIGIN, audience)
    assert.deepEqual(worker.opened, [`${ORIGIN}${expected ?? fallback}`], `${String(input)} (${audience})`)
  }
})

test('sw.js pushsubscriptionchange asks every open window to resubscribe', async () => {
  const messages = []
  const make = (label) => ({ url: `${ORIGIN}/portal`, postMessage: (message) => void messages.push([label, plain(message)]) })
  const worker = createWorker({ clients: [make('a'), make('b')] })
  await worker.dispatch('pushsubscriptionchange', {})
  assert.deepEqual(messages, [['a', { type: 'PUSH_SUBSCRIPTION_CHANGE' }], ['b', { type: 'PUSH_SUBSCRIPTION_CHANGE' }]])
})

// ---------------------------------------------------------------- wiring

test('the portals use the contract endpoints and unsubscribe on logout before clearing the token', () => {
  const portalsSource = read('src/api/pushPortals.ts')
  assert.match(portalsSource, /basePath: '\/portal\/push'/)
  assert.match(portalsSource, /basePath: '\/push'/)
  const auth = read('src/context/AuthContext.tsx')
  assert.ok(auth.indexOf("releasePush('teacher')") !== -1 && auth.indexOf("releasePush('teacher')") < auth.indexOf('localStorage.removeItem(TOKEN_KEY)', auth.indexOf('const logout')))
  const student = read('src/api/hooks/useStudentPortal.ts')
  const logout = student.slice(student.indexOf('export function useStudentLogout'))
  assert.ok(logout.indexOf("releasePush('student')") !== -1 && logout.indexOf("releasePush('student')") < logout.indexOf('localStorage.removeItem(STUDENT_TOKEN_KEY)'))
})

test('the student portal has a bell, a notifications page and its route', () => {
  const app = read('src/App.tsx')
  assert.match(app, /path="\/estudiante\/notificaciones" element=\{<StudentNotificationsPage \/>\}/)
  assert.ok(app.indexOf('/estudiante/notificaciones') < app.indexOf('path="/estudiante/*"'))
  assert.match(read('src/pages/student/StudentPortalLayout.tsx'), /<StudentNotificationBell/)
  const hooks = read('src/api/hooks/useStudentNotifications.ts')
  for (const path of ["'/notifications'", "'/notifications/unread-count'", '`/notifications/${id}/read`', "'/notifications/read-all'"]) assert.ok(hooks.includes(path), path)
  assert.match(hooks, /limit: 20/)
})

test('the teacher notifications page links items and offers the opt-in', () => {
  const page = read('src/pages/NotificationsPage.tsx')
  assert.match(page, /safeNotificationPath/)
  assert.match(page, /<PushOptIn/)
  assert.match(read('src/api/hooks/useNotifications.ts'), /url: string \| null/)
})

const NEW_KEYS = [
  'notifications.title', 'notifications.bell', 'notifications.bell.unread', 'notifications.empty', 'notifications.markAll', 'notifications.unread',
  'push.title', 'push.enable', 'push.enabling', 'push.active', 'push.blocked', 'push.unsupported', 'push.ios', 'push.unavailable', 'push.error', 'push.notConfigured',
]

test('student push copy exists in Spanish and Portuguese, in «tú» form', () => {
  for (const key of NEW_KEYS) {
    assert.ok(es[key] && ptBR[key], key)
  }
  assert.match(es['push.ios'], /iOS 16\.4/)
  assert.match(ptBR['push.ios'], /iOS 16\.4/)
  assert.match(es['push.blocked'], /\btu navegador\b/i)
  assert.equal(es['push.enable'], 'Activar notificaciones')
})

test('package.json wires test:push-notifications', () => {
  const scripts = JSON.parse(read('package.json')).scripts
  assert.equal(scripts['test:push-notifications'], 'node --experimental-strip-types --test scripts/check-push-notifications.mjs')
})

test('history reads the API timestamp as UTC (Bolivia sees 10:55, not 14:55)', async () => {
  const { formatNotificationTime } = await import('../src/lib/pushNotifications.ts')
  assert.match(formatNotificationTime('2026-12-15T14:55:25', 'es'), /10:55/)
  assert.match(formatNotificationTime('2026-12-15T14:55:25', 'pt-BR'), /10:55/)
  assert.match(formatNotificationTime('2026-12-15T14:55:25Z', 'es'), /10:55/)
  assert.doesNotMatch(read('src/pages/student/StudentNotificationsPage.tsx'), /new Date\(item\.created_at\)/)
  assert.doesNotMatch(read('src/pages/NotificationsPage.tsx'), /new Date\(notif\.created_at\)/)
})
