/**
 * Browser side of the opt-in: asks for the permission (only when called from a tap), subscribes the device and registers
 * the subscription with the API of one portal. A browser holds a single push subscription, so a teacher and a student
 * session on the same device share its endpoint; each portal keeps its own record of having registered it and a logout
 * only deletes that portal's registration, never the browser subscription. The browser pieces are injected for tests.
 */
import {
  optInState,
  pushSupport,
  urlBase64ToUint8Array,
  type OptInState,
  type PushEnvironment,
  type PushPermission,
  type PushPortal,
} from './pushNotifications.ts'

export interface PushHttp {
  get: (url: string) => Promise<{ data: { public_key: string | null } }>
  post: (url: string, body: unknown) => Promise<unknown>
  delete: (url: string, config: { data: unknown; headers?: Record<string, string> }) => Promise<unknown>
}

export interface PushPortalConfig {
  portal: PushPortal
  http: PushHttp
  /** `/portal/push` or `/push` under the portal's API base. */
  basePath: string
  /** Who is signed in (user or student id): a registration made by someone else on this device does not count. */
  owner?: string
}

interface BrowserSubscription {
  endpoint: string
  toJSON?: () => { endpoint?: string; keys?: { p256dh?: string; auth?: string } }
}

interface PushRegistration {
  pushManager: {
    getSubscription: () => Promise<BrowserSubscription | null>
    subscribe: (options: { userVisibleOnly: boolean; applicationServerKey: BufferSource }) => Promise<BrowserSubscription>
  }
}

export interface PushDeps {
  env: PushEnvironment
  permission: () => PushPermission
  requestPermission: () => Promise<PushPermission>
  /** The service worker registration with an active worker, or undefined when the page has none (development). */
  getRegistration: () => Promise<PushRegistration | undefined>
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  /** The bearer token of the portal session. */
  readToken: () => string | null
}

export class PushError extends Error {
  code: 'server-not-configured' | 'failed'

  constructor(code: PushError['code']) {
    super(code)
    this.code = code
  }
}

const storageKey = (portal: PushPortal) => `sipad.push.${portal}`

/** The device's current capabilities, read from the browser. */
export function readPushEnvironment(): PushEnvironment {
  const standaloneMedia = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  return {
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: standaloneMedia || (navigator as { standalone?: boolean }).standalone === true,
  }
}

export function browserPushDeps(tokenKey: string): PushDeps {
  return {
    env: readPushEnvironment(),
    permission: () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission),
    requestPermission: () => Notification.requestPermission(),
    getRegistration: async () => {
      if (!('serviceWorker' in navigator)) return undefined
      // The service worker registers in production builds only: without a registration there is nothing to wait for.
      if (!(await navigator.serviceWorker.getRegistration())) return undefined
      return navigator.serviceWorker.ready
    },
    storage: localStorage,
    readToken: () => localStorage.getItem(tokenKey),
  }
}

interface Registered {
  owner: string
  endpoint: string
}

/** What this device remembers of the portal's registration, whoever made it. */
function recorded(config: PushPortalConfig, deps: PushDeps): Registered | null {
  try {
    const value: unknown = JSON.parse(deps.storage.getItem(storageKey(config.portal)) ?? 'null')
    const { owner, endpoint } = (value ?? {}) as Partial<Registered>
    return typeof owner === 'string' && typeof endpoint === 'string' ? { owner, endpoint } : null
  } catch {
    return null
  }
}

export interface PushInspection {
  state: OptInState
  /** This portal registered a subscription the browser no longer has: register the current one (no prompt needed). */
  needsResync: boolean
}

/** Reads the opt-in state of a portal on this device. Never prompts. */
export async function inspectPush(config: PushPortalConfig, deps: PushDeps): Promise<PushInspection> {
  const support = pushSupport(deps.env)
  if (support !== 'supported') return { state: optInState({ support, hasRegistration: false, permission: 'default', subscribedHere: false }), needsResync: false }
  const registration = await deps.getRegistration().catch(() => undefined)
  const permission = deps.permission()
  const record = recorded(config, deps)
  const known = record && record.owner === (config.owner ?? '') ? record.endpoint : null
  const current = registration && permission === 'granted' ? await registration.pushManager.getSubscription().catch(() => null) : null
  const subscribedHere = Boolean(current && known === current.endpoint)
  const state = optInState({ support, hasRegistration: Boolean(registration), permission, subscribedHere })
  return { state, needsResync: Boolean(registration) && permission === 'granted' && Boolean(known) && !subscribedHere }
}

/**
 * The tap on «Activar notificaciones»: permission, subscription and registration with the API.
 * Resolves with the state it ended in; throws PushError when the server cannot take the subscription.
 */
export async function enablePush(config: PushPortalConfig, deps: PushDeps): Promise<OptInState> {
  const support = pushSupport(deps.env)
  if (support !== 'supported') return support
  const registration = await deps.getRegistration().catch(() => undefined)
  if (!registration) return 'unavailable'

  let permission = deps.permission()
  if (permission === 'default') permission = await deps.requestPermission()
  if (permission === 'denied') return 'blocked'
  if (permission !== 'granted') return 'idle'

  try {
    const { data } = await config.http.get(`${config.basePath}/public-key`)
    if (!data.public_key) throw new PushError('server-not-configured')
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(data.public_key) }))
    const json = subscription.toJSON?.()
    const endpoint = json?.endpoint ?? subscription.endpoint
    if (!json?.keys?.p256dh || !json.keys.auth) throw new PushError('failed')
    await config.http.post(`${config.basePath}/subscriptions`, { endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } })
    deps.storage.setItem(storageKey(config.portal), JSON.stringify({ owner: config.owner ?? '', endpoint }))
    return 'active'
  } catch (error) {
    throw error instanceof PushError ? error : new PushError('failed')
  }
}

/**
 * Logout: deletes this portal's registration of the device and forgets it. The browser subscription stays, because the
 * other portal may be using it. Uses the session token explicitly (the caller clears it right after) and never throws.
 */
export async function releasePortalSubscription(config: PushPortalConfig, deps: PushDeps): Promise<void> {
  try {
    const endpoint = recorded(config, deps)?.endpoint
    if (!endpoint) return
    deps.storage.removeItem(storageKey(config.portal))
    const token = deps.readToken()
    await config.http.delete(`${config.basePath}/subscriptions`, { data: { endpoint }, headers: token ? { Authorization: `Bearer ${token}` } : undefined })
  } catch {
    // Best effort: a failed call must never keep the user from leaving.
  }
}
