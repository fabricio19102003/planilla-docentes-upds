/** Pure core of Web Push in the browser: support and opt-in state, payload → notification, safe click targets. Mirrored by public/sw.js. */

export type PushPortal = 'teacher' | 'student'
export type PushPermission = 'default' | 'granted' | 'denied'

/** What the service worker and the app draw: the existing app icons. */
export const PUSH_ICON = '/icons/icon-192.png'
export const PUSH_BADGE = '/icons/favicon-48.png'

const PORTAL_ROOT: Record<PushPortal, string> = { teacher: '/portal', student: '/estudiante' }
/** Where a notification with no (or an unsafe) link lands: the history page of its portal. */
const PORTAL_HISTORY: Record<PushPortal, string> = { teacher: '/portal/notifications', student: '/estudiante/notificaciones' }

/** Decodes the unpadded base64url VAPID public key into the bytes `pushManager.subscribe` expects. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index)
  return bytes
}

// ---- support and opt-in state ----

export interface PushEnvironment {
  hasServiceWorker: boolean
  hasPushManager: boolean
  hasNotification: boolean
  userAgent: string
  platform?: string
  maxTouchPoints?: number
  /** Running as the installed app (home-screen icon), not in a browser tab. */
  standalone: boolean
}

export type PushSupport = 'supported' | 'ios-install' | 'unsupported'

/** iPhone, iPod and iPad; iPadOS reports itself as a Mac with touch points. */
export function isIos(env: Pick<PushEnvironment, 'userAgent' | 'platform' | 'maxTouchPoints'>): boolean {
  if (/iPhone|iPad|iPod/.test(env.userAgent)) return true
  return env.platform === 'MacIntel' && (env.maxTouchPoints ?? 0) > 1
}

/** Push works in the browsers that have all three APIs; on iOS only once the app is installed on the home screen (16.4+). */
export function pushSupport(env: PushEnvironment): PushSupport {
  if (isIos(env) && !env.standalone) return 'ios-install'
  return env.hasServiceWorker && env.hasPushManager && env.hasNotification ? 'supported' : 'unsupported'
}

export type OptInState = 'ios-install' | 'unsupported' | 'unavailable' | 'blocked' | 'active' | 'idle'

export interface OptInInput {
  support: PushSupport
  /** A service worker registration exists (production builds only). */
  hasRegistration: boolean
  permission: PushPermission
  /** This portal registered the device subscription with the API. */
  subscribedHere: boolean
}

export function optInState({ support, hasRegistration, permission, subscribedHere }: OptInInput): OptInState {
  if (support !== 'supported') return support
  if (!hasRegistration) return 'unavailable'
  if (permission === 'denied') return 'blocked'
  return permission === 'granted' && subscribedHere ? 'active' : 'idle'
}

// ---- payload → notification ----

export interface PushPayload {
  title: string
  body: string
  url: string | null
  tag?: string
  notification_id?: number
  audience?: PushPortal
}

const GENERIC_TITLE = 'UPDS Cobija'

function isPortal(value: unknown): value is PushPortal {
  return value === 'teacher' || value === 'student'
}

/** The JSON of a push message, or a generic payload when it is empty or unreadable. */
export function parsePushPayload(text: string | null | undefined): PushPayload {
  const generic: PushPayload = { title: GENERIC_TITLE, body: '', url: null }
  if (!text) return generic
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return generic
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return generic
  const record = value as Record<string, unknown>
  const payload: PushPayload = {
    title: typeof record.title === 'string' && record.title ? record.title : GENERIC_TITLE,
    body: typeof record.body === 'string' ? record.body : '',
    url: typeof record.url === 'string' ? record.url : null,
  }
  if (typeof record.tag === 'string' && record.tag) payload.tag = record.tag
  if (typeof record.notification_id === 'number') payload.notification_id = record.notification_id
  if (isPortal(record.audience)) payload.audience = record.audience
  return payload
}

/** The path (with query and hash) when `url` stays on this origin inside the portal of `audience` (either portal without one). */
export function safeNotificationPath(url: unknown, origin: string, audience?: PushPortal): string | null {
  if (typeof url !== 'string' || !(url.startsWith('/') || /^https?:\/\//i.test(url))) return null
  let parsed: URL
  try {
    parsed = new URL(url, origin)
  } catch {
    return null
  }
  if (parsed.origin !== origin) return null
  const roots = audience ? [PORTAL_ROOT[audience]] : Object.values(PORTAL_ROOT)
  const inPortal = roots.some((root) => parsed.pathname === root || parsed.pathname.startsWith(`${root}/`))
  return inPortal ? `${parsed.pathname}${parsed.search}${parsed.hash}` : null
}

/** Where a click goes: the safe link, else the notifications page of the audience, else the app root. */
export function resolveNotificationUrl(url: unknown, origin: string, audience?: PushPortal): string {
  return safeNotificationPath(url, origin, audience) ?? (audience ? PORTAL_HISTORY[audience] : '/')
}

export interface PushNotificationView {
  title: string
  options: {
    body: string
    icon: string
    badge: string
    tag?: string
    data: { url: string; notification_id?: number; audience?: PushPortal }
  }
}

export function notificationFromPayload(payload: PushPayload, origin: string): PushNotificationView {
  const tag = payload.tag ?? (payload.notification_id !== undefined ? `sipad-${payload.notification_id}` : undefined)
  const data: PushNotificationView['options']['data'] = { url: resolveNotificationUrl(payload.url, origin, payload.audience) }
  if (payload.notification_id !== undefined) data.notification_id = payload.notification_id
  if (payload.audience) data.audience = payload.audience
  const options: PushNotificationView['options'] = { body: payload.body, icon: PUSH_ICON, badge: PUSH_BADGE, data }
  if (tag) options.tag = tag
  return { title: payload.title || GENERIC_TITLE, options }
}

const HAS_OFFSET = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** Date and time of a notification in Bolivia. The API sends naive UTC («2026-12-15T14:55:25»), so a value without an offset is read as UTC. */
export function formatNotificationTime(value: string, locale: string): string {
  const ms = Date.parse(HAS_OFFSET.test(value) ? value : `${value}Z`)
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'America/La_Paz', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(ms)
}
