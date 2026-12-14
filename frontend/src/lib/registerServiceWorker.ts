/** Service worker registration, update flow and stale-chunk recovery. Nothing here runs outside a production build. */

const SW_URL = '/sw.js'
const CHUNK_RELOAD_KEY = 'sipad-chunk-reload'
/** A second chunk failure within this window means the reload did not help: stop instead of looping. */
const CHUNK_RELOAD_WINDOW_MS = 30_000

interface WaitingWorker {
  /** `activating`/`activated` once some tab asked it to take over. */
  state?: string
  postMessage: (message: { type: string }) => void
}

interface InstallingWorker extends WaitingWorker {
  state: string
  addEventListener: (type: 'statechange', listener: () => void) => void
}

interface Registration {
  waiting: WaitingWorker | null
  installing: InstallingWorker | null
  addEventListener: (type: 'updatefound', listener: () => void) => void
  update: () => Promise<unknown>
}

export interface WorkerContainer {
  controller: unknown
  register: (url: string, options: { scope: string }) => Promise<Registration>
  addEventListener: (type: 'controllerchange', listener: () => void) => void
}

interface ControllerContainer {
  controller: WaitingWorker | null
}

/** The browser's service worker container, or undefined where there is none (old browsers, insecure origins). */
function browserContainer(): ServiceWorkerContainer | undefined {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined
}

interface RegisterOptions {
  enabled?: boolean
  container?: WorkerContainer
  whenLoaded?: (run: () => void) => void
  reload?: () => void
}

// ---- update store (read by the <UpdatePrompt /> toast) ----

let waitingWorker: WaitingWorker | null = null
let currentRegistration: Registration | null = null
let updateRequested = false
/** The controller changed after the update was announced: another tab already activated it, this page still runs the old code. */
let controllerChanged = false
let reloading = false
let reloadPage: () => void = () => window.location.reload()
const listeners = new Set<() => void>()

export function subscribeToUpdate(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function isUpdateReady(): boolean {
  return waitingWorker !== null
}

function markUpdateReady(worker: WaitingWorker) {
  if (waitingWorker === worker) return
  waitingWorker = worker
  controllerChanged = false
  listeners.forEach((listener) => listener())
}

/** Another tab already took the waiting worker over: there is nothing left to activate, only this page to reload. */
function activatedElsewhere(worker: WaitingWorker): boolean {
  return (
    controllerChanged ||
    worker.state === 'activating' ||
    worker.state === 'activated' ||
    currentRegistration?.waiting === null
  )
}

function reloadThisPage() {
  if (reloading) return
  reloading = true
  reloadPage()
}

/** Activates the waiting worker; the page reloads once, when the new worker takes control. */
export function applyUpdate({ reload }: { reload?: () => void } = {}) {
  if (!waitingWorker) return
  if (reload) reloadPage = reload
  updateRequested = true
  // No second controllerchange will come for a worker that is already active: reload onto it right away.
  if (activatedElsewhere(waitingWorker)) return reloadThisPage()
  waitingWorker.postMessage({ type: 'SKIP_WAITING' })
}

function onControllerChange() {
  // The first install also claims the page; only a user-accepted update reloads it.
  if (!updateRequested) {
    controllerChanged = true
    return
  }
  reloadThisPage()
}

function watchRegistration(registration: Registration, container: WorkerContainer) {
  // A waiting worker next to an existing controller is an update; without a controller it is the first install.
  if (registration.waiting && container.controller) markUpdateReady(registration.waiting)
  registration.addEventListener('updatefound', () => {
    const installing = registration.installing
    if (!installing) return
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && container.controller) markUpdateReady(installing)
    })
  })
}

export function registerServiceWorker({
  enabled = import.meta.env.PROD,
  container = browserContainer() as WorkerContainer | undefined,
  whenLoaded = (run) => (document.readyState === 'complete' ? run() : window.addEventListener('load', run, { once: true })),
  reload,
}: RegisterOptions = {}) {
  if (!enabled || !container) return
  if (reload) reloadPage = reload
  updateRequested = false
  reloading = false
  controllerChanged = false
  container.addEventListener('controllerchange', onControllerChange)
  whenLoaded(() => {
    container
      .register(SW_URL, { scope: '/' })
      .then((registration) => {
        currentRegistration = registration
        watchRegistration(registration, container)
        // An installed app can stay open for days: look for a new version whenever it comes back to the foreground.
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') void registration.update().catch(() => undefined)
        })
      })
      .catch(() => undefined)
  })
}

/** Logout on a shared device: ask the worker to drop its runtime caches. */
export function clearServiceWorkerCaches(container: ControllerContainer | undefined = browserContainer()) {
  container?.controller?.postMessage({ type: 'CLEAR_CACHES' })
}

// ---- stale chunks after a deploy ----

export function isChunkLoadError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  if (name === 'ChunkLoadError') return true
  return (
    typeof message === 'string' &&
    /dynamically imported module|importing a module script failed|loading (css )?chunk/i.test(message)
  )
}

interface ReloadOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  reload?: () => void
  now?: () => number
}

/** Reloads the page unless it already did so a moment ago. Returns whether it reloaded. */
export function reloadOnce({
  storage = sessionStorage,
  reload = () => window.location.reload(),
  now = Date.now,
}: ReloadOptions = {}): boolean {
  const last = Number(storage.getItem(CHUNK_RELOAD_KEY))
  if (last && now() - last < CHUNK_RELOAD_WINDOW_MS) return false
  storage.setItem(CHUNK_RELOAD_KEY, String(now()))
  reload()
  return true
}

export function installChunkErrorRecovery({
  enabled = import.meta.env.PROD,
  target = window,
  ...reloadOptions
}: ReloadOptions & { enabled?: boolean; target?: Pick<Window, 'addEventListener'> } = {}) {
  if (!enabled) return
  // Vite fires this when a preloaded dynamic import fails (the hashed file is gone after a deploy).
  target.addEventListener('vite:preloadError', (event) => {
    event.preventDefault()
    reloadOnce(reloadOptions)
  })
  target.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadError(event.reason)) reloadOnce(reloadOptions)
  })
}
