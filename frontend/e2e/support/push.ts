import type { Page } from '@playwright/test'

export const E2E_ENDPOINT = 'https://push.e2e.test/endpoint-1'

export interface FakePushOptions {
  /** Notification.permission before the tap. */
  permission?: 'default' | 'granted' | 'denied'
  /** What the permission prompt answers when asked. */
  prompt?: 'granted' | 'denied' | 'default'
  /** The page has a service worker registration (production builds); false is the development case. */
  registration?: boolean
  /** The browser already holds a push subscription. */
  subscribed?: boolean
  /** Remove PushManager and Notification, as iPhone Safari does outside an installed app. */
  unsupported?: boolean
  /** Pretend to be an iPhone (user agent only; combine with `unsupported` for a Safari tab). */
  iphone?: boolean
}

export const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1'

/** Replaces PushManager, Notification and the service worker container with fakes the specs can inspect through `window.__push`. */
export async function mockPushBrowser(page: Page, options: FakePushOptions = {}) {
  await page.addInitScript(
    ({ permission, prompt, registration, subscribed, unsupported, iphone, userAgent, endpoint }) => {
      if (iphone) Object.defineProperty(navigator, 'userAgent', { value: userAgent, configurable: true })
      const state = { permission, asked: 0, subscribeCalls: 0, serverKey: [] as number[] }
      ;(window as unknown as { __push: typeof state }).__push = state
      if (unsupported) {
        Reflect.deleteProperty(window, 'PushManager')
        Reflect.deleteProperty(window, 'Notification')
        return
      }
      class FakeNotification {
        static get permission() {
          return state.permission
        }
        static async requestPermission() {
          state.asked += 1
          state.permission = prompt
          return prompt
        }
      }
      Object.defineProperty(window, 'Notification', { value: FakeNotification, configurable: true })
      Object.defineProperty(window, 'PushManager', { value: class FakePushManager {}, configurable: true })

      let current: { endpoint: string; toJSON: () => unknown } | null = subscribed
        ? { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'P256DH', auth: 'AUTH' } }) }
        : null
      const pushManager = {
        getSubscription: async () => current,
        subscribe: async (subscribeOptions: { userVisibleOnly: boolean; applicationServerKey: ArrayBuffer }) => {
          state.subscribeCalls += 1
          state.serverKey = Array.from(new Uint8Array(subscribeOptions.applicationServerKey))
          current = { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'P256DH', auth: 'AUTH' } }) }
          return current
        },
      }
      const fakeRegistration = { pushManager }
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: null,
          ready: Promise.resolve(fakeRegistration),
          getRegistration: async () => (registration ? fakeRegistration : undefined),
          register: async () => fakeRegistration,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        },
      })
    },
    {
      permission: options.permission ?? 'default',
      prompt: options.prompt ?? 'granted',
      registration: options.registration ?? true,
      subscribed: options.subscribed ?? false,
      unsupported: options.unsupported ?? false,
      iphone: options.iphone ?? false,
      userAgent: IPHONE_UA,
      endpoint: E2E_ENDPOINT,
    },
  )
}

export function pushState(page: Page) {
  return page.evaluate(() => (window as unknown as { __push: { permission: string; asked: number; subscribeCalls: number; serverKey: number[] } }).__push)
}

/** Remember a registration of this device for a portal, as the app does after a successful opt-in. */
export async function rememberRegistration(page: Page, portal: 'teacher' | 'student', owner: string) {
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: `sipad.push.${portal}`, value: JSON.stringify({ owner, endpoint: E2E_ENDPOINT }) },
  )
}
